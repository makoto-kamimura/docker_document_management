import { useCallback, useEffect, useState } from "react";
import {
  addMark as postMark,
  deleteMark,
  getFamilyStatus,
  getMe,
  listComments,
  listMarks,
  type Comment,
  type FamilyStatus,
  type Mark,
} from "../api/client";
import { sortMarks } from "../pageImage";

// 書類詳細の「家族の確認状況」・コメント・画像の印。FamilyPanel・MarkList（表示）と
// ActionBar（送信）・ImageViewer（印を付ける）で共有する。
export function useDocFamily(docId: string, reloadKey: number) {
  const [status, setStatus] = useState<FamilyStatus | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [myId, setMyId] = useState<string | null>(null);

  const load = useCallback(() => {
    getFamilyStatus(docId).then(setStatus).catch(() => {});
    listComments(docId).then(setComments).catch(() => {});
    listMarks(docId).then(setMarks).catch(() => {});
  }, [docId]);

  useEffect(() => { load(); }, [load, reloadKey]);
  useEffect(() => { getMe().then((u) => setMyId(u.id)).catch(() => {}); }, []);

  const appendComment = useCallback((c: Comment) => setComments((prev) => [...prev, c]), []);
  const mine = status?.members.find((m) => m.user_id === myId) ?? null;


  const addMark = useCallback(
    async (mark: Pick<Mark, "page" | "x" | "y" | "label">) => {
      const added = await postMark(docId, mark);
      setMarks((prev) => sortMarks([...prev, added]));
    },
    [docId]
  );
  const removeMark = useCallback(
    async (mark: Mark) => {
      await deleteMark(docId, mark.id);
      setMarks((prev) => prev.filter((m) => m.id !== mark.id));
    },
    [docId]
  );

  return { status, comments, marks, myId, mine, appendComment, addMark, removeMark };
}
