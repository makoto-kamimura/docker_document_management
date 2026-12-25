"""パスワードでのログインの失敗の回数の制限（README の16章）。

失敗だけを数える。利用者がいないメールアドレスも、いるときと同じように数えて同じ応答を返す。
回数は API のプロセスのメモリで持つ（1 プロセスで動かす前提。再起動で数え直しになる）。
"""

import hashlib
import math
import threading
import time

WINDOW_SECONDS = 15 * 60
# 同じ接続元から同じアカウントへの失敗。こちらを先に止め、1 か所の打ち間違いでほかの場所のログインを止めない
PER_SOURCE = 10
# 接続元を問わない、同じアカウントへの失敗の合計
PER_ACCOUNT = 30
_SWEEP_SIZE = 10_000

_lock = threading.Lock()
_buckets: dict[str, tuple[float, int]] = {}  # キー → (数え始めた時刻, 回数)


def _now() -> float:
    return time.monotonic()


def reset() -> None:
    with _lock:
        _buckets.clear()


class LoginThrottle:
    def __init__(self, user_id, email: str, ip: str | None):
        # メールアドレスの書き方の違いで別々に数えないよう、利用者がいれば ID で数える
        account = (
            f"user:{user_id}"
            if user_id is not None
            else "email:" + hashlib.sha256(email.strip().lower().encode()).hexdigest()
        )
        self._account_key = account
        self._source_key = f"{account}:{ip}"

    def retry_after(self) -> int | None:
        """止めているなら、あと何秒待つか。止めていなければ None。"""
        now = _now()
        waits = []
        with _lock:
            for key, limit in ((self._source_key, PER_SOURCE), (self._account_key, PER_ACCOUNT)):
                started, count = _buckets.get(key, (now, 0))
                left = WINDOW_SECONDS - (now - started)
                if count >= limit and left > 0:
                    waits.append(max(1, math.ceil(left)))
        return max(waits, default=None)

    def fail(self) -> None:
        now = _now()
        with _lock:
            if len(_buckets) > _SWEEP_SIZE:
                for key in [k for k, (s, _) in _buckets.items() if now - s >= WINDOW_SECONDS]:
                    del _buckets[key]
            for key in (self._source_key, self._account_key):
                started, count = _buckets.get(key, (now, 0))
                _buckets[key] = (now, 1) if now - started >= WINDOW_SECONDS else (started, count + 1)

    def succeed(self) -> None:
        """ログインできたら、その接続元の分だけ数え直す。"""
        with _lock:
            _buckets.pop(self._source_key, None)
