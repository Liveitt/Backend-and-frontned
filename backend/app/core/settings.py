"""Small, dependency-free settings layer for Liveit's runtime infrastructure."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse


def _env_bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    try:
        value = int(raw) if raw else default
    except ValueError:
        return default
    return max(minimum, value)


def _env_list(name: str) -> tuple[str, ...]:
    return tuple(
        item.strip()
        for item in os.getenv(name, "").split(",")
        if item.strip()
    )


def _default_audit_path() -> str:
    if Path("/data").is_dir():
        return "/data/audit.jsonl"
    return "data/audit.jsonl"


def _trusted_hosts(
    frontend_url: str, env: str, cors_origins: tuple[str, ...]
) -> tuple[str, ...]:
    """Host allow-list used by TrustedHostMiddleware.

    Setting TRUSTED_HOSTS explicitly always wins, including an explicit empty
    value (which disables the check). Outside production the check stays
    disabled so local dev and self-hosters work without configuring it. In
    production/staging we derive safe defaults from the already-configured
    public origins when the variable is unset, so requests carrying an
    arbitrary spoofed Host are rejected without forcing every self-hoster to
    set a new variable. Loopback names stay allowed for container/platform
    health probes; host-sensitive login and canonical links are already
    allowlist-guarded. If no public origin was configured at all, leave the
    check disabled rather than guessing.
    """
    if "TRUSTED_HOSTS" in os.environ:
        return _env_list("TRUSTED_HOSTS")
    if env not in {"prod", "staging"}:
        return ()

    hosts: set[str] = set()
    candidates: list[str] = []
    public_base = os.getenv("PUBLIC_BASE_URL", "").strip()
    if public_base:
        candidates.append(public_base)
    if os.getenv("FRONTEND_URL", "").strip():
        candidates.append(frontend_url)
    candidates.extend(cors_origins)
    for candidate in candidates:
        host = (urlparse(candidate).hostname or "").strip().lower()
        if not host or host in {"localhost", "127.0.0.1", "::1"}:
            continue
        hosts.add(host)
        if host.startswith("www."):
            hosts.add(host[4:])
        else:
            hosts.add(f"www.{host}")
    if not hosts:
        return ()
    # Loopback probes are not public origins, but a container/platform health
    # check commonly requests http://127.0.0.1:8000 or http://localhost:8000.
    hosts.update({"localhost", "127.0.0.1", "[::1]", "0.0.0.0"})
    if "liveit.site" in hosts:
        # Legacy alias + platform-internal probes for this deployment.
        hosts.add("liveit.fastapicloud.dev")
        hosts.add("*.fastapicloud.dev")
    return tuple(sorted(hosts))


def _cors_origins(frontend_url: str, env: str) -> tuple[str, ...]:
    origins: set[str] = set()
    # Local dev origins only outside production: in prod the SPA is
    # same-origin, and a standing localhost origin with credentials is an
    # unnecessary hole. In production the default localhost frontend URL
    # (what an unset FRONTEND_URL falls back to) is dropped for the same
    # reason — a page served from the operator's own machine must not get
    # credentialed CORS or a CSRF pass. An explicitly configured
    # FRONTEND_URL and extra origins via CORS_ORIGINS are still trusted.
    if env not in {"prod", "staging"}:
        origins.add(frontend_url)
        origins.update(
            {
                "http://localhost:7180",
                "http://127.0.0.1:7180",
                "http://localhost:8180",
                "http://127.0.0.1:8180",
            }
        )
    elif os.getenv("FRONTEND_URL", "").strip():
        origins.add(frontend_url)
    origins.update(_env_list("CORS_ORIGINS"))
    return tuple(sorted(origins))


@dataclass(frozen=True)
class Settings:
    APP_NAME: str
    APP_VERSION: str
    ENV: str
    DEBUG: bool

    LOG_LEVEL: str
    LOG_JSON: bool
    LOG_SLOW_MS: int

    TRUSTED_HOSTS: tuple[str, ...]
    TRUST_PROXY_HEADERS: bool
    TRUST_CF_HEADERS: bool

    CORS_ORIGINS: tuple[str, ...]
    CORS_ALLOW_HEADERS: tuple[str, ...]
    CORS_ALLOW_METHODS: tuple[str, ...]
    CORS_ALLOW_CREDENTIALS: bool

    SECURITY_HEADERS: bool
    HSTS_ENABLED: bool
    GZIP_MIN_BYTES: int

    RATE_LIMIT_ENABLED: bool
    RATE_LIMIT_PER_MINUTE: int
    RATE_LIMIT_SENSITIVE_PER_MINUTE: int
    RATE_LIMIT_WINDOW_SECONDS: int

    AUDIT_LOG_ENABLED: bool
    AUDIT_LOG_PATH: str

    # Sliding inactivity expiry for paired device tokens (phone/extension).
    DEVICE_TOKEN_DAYS: int

    # Feedback notifications. Every note is stored in the database; when SMTP
    # is configured it is also emailed to FEEDBACK_EMAIL_TO.
    FEEDBACK_EMAIL_TO: str
    SMTP_HOST: str
    SMTP_PORT: int
    SMTP_USER: str
    SMTP_PASSWORD: str
    SMTP_FROM: str
    SMTP_STARTTLS: bool

    @property
    def is_prod(self) -> bool:
        return self.ENV in {"prod", "staging"}


# APP_ENV accepts common aliases so a deployment that sets "production"
# still gets production behaviour (docs off, HSTS on, localhost CORS off).
_APP_ENV_ALIASES = {
    "production": "prod",
    "prod": "prod",
    "staging": "staging",
    "stage": "staging",
    "development": "dev",
    "local": "dev",
    "dev": "dev",
    "testing": "test",
    "test": "test",
}


def _load() -> Settings:
    env = (os.getenv("APP_ENV") or os.getenv("ENV") or "dev").strip().lower()
    env = _APP_ENV_ALIASES.get(env, env)
    frontend_url = (
        os.getenv("FRONTEND_URL") or "http://localhost:8180"
    ).strip().rstrip("/")
    cors_origins = _cors_origins(frontend_url, env)
    return Settings(
        APP_NAME=os.getenv("APP_NAME", "Liveit"),
        APP_VERSION=os.getenv("APP_VERSION", "1.0.0"),
        ENV=env,
        DEBUG=_env_bool("DEBUG", False),
        LOG_LEVEL=os.getenv("LOG_LEVEL", "INFO").upper(),
        LOG_JSON=_env_bool("LOG_JSON", env in {"prod", "staging"}),
        LOG_SLOW_MS=_env_int("LOG_SLOW_MS", 800, 0),
        TRUSTED_HOSTS=_trusted_hosts(frontend_url, env, cors_origins),
        TRUST_PROXY_HEADERS=_env_bool("TRUST_PROXY_HEADERS", False),
        TRUST_CF_HEADERS=_env_bool("TRUST_CF_HEADERS", False),
        CORS_ORIGINS=cors_origins,
        CORS_ALLOW_HEADERS=(
            "Content-Type",
            "Authorization",
            "X-Request-ID",
            "X-CSRF-Token",
            "X-Liveit-Token",
            "X-Liveit-Device",
            "X-Liveit-Date",
        ),
        CORS_ALLOW_METHODS=("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"),
        CORS_ALLOW_CREDENTIALS=True,
        SECURITY_HEADERS=_env_bool("SECURITY_HEADERS", True),
        HSTS_ENABLED=_env_bool(
            "HSTS_ENABLED", env in {"prod", "staging"}
        ),
        GZIP_MIN_BYTES=_env_int("GZIP_MIN_BYTES", 1000, 0),
        RATE_LIMIT_ENABLED=_env_bool("RATE_LIMIT_ENABLED", True),
        RATE_LIMIT_PER_MINUTE=_env_int("RATE_LIMIT_PER_MINUTE", 600, 1),
        RATE_LIMIT_SENSITIVE_PER_MINUTE=_env_int(
            "RATE_LIMIT_SENSITIVE_PER_MINUTE", 120, 1
        ),
        RATE_LIMIT_WINDOW_SECONDS=_env_int("RATE_LIMIT_WINDOW_SECONDS", 60, 1),
        AUDIT_LOG_ENABLED=_env_bool("AUDIT_LOG_ENABLED", True),
        AUDIT_LOG_PATH=os.getenv("AUDIT_LOG_PATH", "").strip()
        or _default_audit_path(),
        DEVICE_TOKEN_DAYS=_env_int("DEVICE_TOKEN_DAYS", 180, 1),
        FEEDBACK_EMAIL_TO=os.getenv(
            "FEEDBACK_EMAIL_TO", "crzyfprojects@gmail.com"
        ).strip()
        or "crzyfprojects@gmail.com",
        SMTP_HOST=os.getenv("SMTP_HOST", "").strip(),
        SMTP_PORT=_env_int("SMTP_PORT", 587, 1),
        SMTP_USER=os.getenv("SMTP_USER", "").strip(),
        SMTP_PASSWORD=os.getenv("SMTP_PASSWORD", ""),
        SMTP_FROM=os.getenv("SMTP_FROM", "").strip(),
        SMTP_STARTTLS=_env_bool("SMTP_STARTTLS", True),
    )


settings = _load()
