"""CORS で許すオリジン"""
from fastapi.testclient import TestClient

from app.core.config import Settings, settings
from app.main import app


def preflight(origin: str):
    return TestClient(app).options(
        "/api/v1/health",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
        },
    )


def test_origins_from_settings():
    assert Settings(web_base_url="https://docs.example.com/app", cors_allow_origins="").cors_origins == ["https://docs.example.com"]
    many = Settings(cors_allow_origins=" https://a.example.com/, http://localhost:5173 ")
    assert many.cors_origins == ["https://a.example.com", "http://localhost:5173"]


def test_only_allowed_origins_get_headers():
    allowed = settings.cors_origins[0]
    assert preflight(allowed).headers["access-control-allow-origin"] == allowed
    assert "access-control-allow-origin" not in preflight("https://other.example.com").headers
