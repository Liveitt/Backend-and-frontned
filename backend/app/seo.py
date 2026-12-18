"""Crawlable HTML for the public pages.

The app is a client-rendered SPA: ``index.html`` ships an empty ``#root`` and
the browser fills it in. Google can render that, but link unfurlers, Bing and
other crawlers often cannot, and every public URL otherwise returns the same
title and description.

This module is a small server-side pre-renderer. For the known public routes it
returns the built ``index.html`` with:

* a route-specific ``<title>``, description, canonical and Open Graph tags,
* JSON-LD structured data (``SoftwareApplication`` on the landing page),
* a ``<noscript>`` content block with the page's real heading and copy.

The React app still takes over on load, so signed-in behaviour is unchanged.
``/app/*`` stays client-only and is deliberately excluded from the sitemap and
disallowed in ``robots.txt``.
"""

from __future__ import annotations

import html
import json
import os
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from fastapi import Request

from .core.settings import settings

APP_NAME = "Liveit"
ADDON_URL = "https://addons.mozilla.org/firefox/addon/liveit/"

# The public home of the hosted app. The platform default still answers so
# old bookmarks and extension installs keep working, but only this origin is
# canonical, so crawlers do not see two copies of every page.
HOSTED_CANONICAL = "https://liveit.site"
HOSTED_ORIGINS = frozenset({HOSTED_CANONICAL, "https://liveit.fastapicloud.dev"})
LANDING_DESCRIPTION = (
    "Liveit is a private screen-time and focus tracker for the browser. See "
    "where your attention goes, then protect the hours that matter."
)

# Kept in sync with the FAQ rendered on the landing page. Search engines require
# the FAQ structured data to match visible content.
LANDING_FAQ: tuple[tuple[str, str], ...] = (
    (
        "What exactly does Liveit track?",
        "The Liveit browser extension records the active tab's hostname and "
        "time. It never records page content, full URLs, keystrokes, messages, "
        "the camera or the microphone.",
    ),
    (
        "Does Liveit see my screen?",
        "No. The browser extension only sees the active tab's hostname — never "
        "page content.",
    ),
    (
        "Does it track which websites I visit?",
        "Yes. It records the active site's hostname, minutes and visit count so "
        "your Browser page can show per-site history.",
    ),
    (
        "Is my data private?",
        "Yes. Every account has its own isolated workspace, so your data is "
        "visible only to you. Device tokens are stored as hashes, Google is used "
        "only to sign in, and there are no ads, third-party analytics or "
        "tracking pixels.",
    ),
    (
        "Where is my data stored?",
        "In Liveit's hosted database, protected in transit with HTTPS. It is "
        "linked to your account and never shared with other users. See the "
        "privacy policy for the full details.",
    ),
    (
        "What do I need to use Liveit?",
        "A modern browser and the Liveit extension for Chrome, Edge or Firefox. "
        "The dashboard and focus mode both run on the web.",
    ),
    (
        "Is there an Android app?",
        "Not yet. Liveit currently ships the browser extension. The Android app "
        "is planned and will join the same dashboard later.",
    ),
    (
        "How does focus mode work?",
        "Start a focus block and Liveit blocks sites outside your allowlist, "
        "replacing them with a focus screen. You can stop the block at any time.",
    ),
    (
        "How is focus time counted?",
        "Minutes spent on sites in your focus allowlist count as focus time, "
        "not as other browsing, so the same minute is never counted twice.",
    ),
    (
        "Is Liveit really free?",
        "Yes — free forever, with no paid tier, trial or credit card. If it "
        "helps you, you can leave a voluntary donation through Buy me a coffee; "
        "donations buy nothing extra and are optional.",
    ),
    (
        "How do I delete my data?",
        "Open the data deletion page or email the address listed there. You can "
        "also revoke browser tokens in Settings. Deleting your account removes "
        "your browsing history, profile and sign-in sessions.",
    ),
)


@dataclass(frozen=True)
class PublicPage:
    path: str
    title: str
    description: str
    heading: str
    body: tuple[str, ...]
    page_type: str = "WebPage"
    priority: str = "0.6"
    changefreq: str = "monthly"


PUBLIC_PAGES: tuple[PublicPage, ...] = (
    PublicPage(
        path="/",
        title="Liveit — Private screen time, focus and attention tracker",
        description=LANDING_DESCRIPTION,
        heading="Know where your attention goes.",
        body=(
            "A private dashboard for the time you spend in your browser, with a "
            "focus timer and distraction blocking that sit next to the numbers "
            "instead of judging them.",
            "Liveit counts browser minutes by hostname, then syncs the daily "
            "totals to your own account. It never reads page content, full URLs, "
            "form data or credentials.",
            "See where the hours went and protect deep-work blocks with a "
            "website allow-list. The Android app is planned for later.",
        ),
        page_type="SoftwareApplication",
        priority="1.0",
        changefreq="weekly",
    ),
    PublicPage(
        path="/about",
        title="About Liveit — Private screen time and focus tracker",
        description=(
            "What the Liveit browser tracker does, how the extension records "
            "hostnames only, and why the dashboard stays private and free."
        ),
        heading="About Liveit",
        body=(
            "Liveit is a private screen-time and focus tracker for the browser. "
            "It brings browser minutes by hostname, focus sessions and "
            "distraction blocking into one calm dashboard.",
            "The browser extension records only the active tab's hostname and "
            "minutes. It never reads full URLs, page content, form data, "
            "messages or credentials. Every account has an isolated workspace.",
            "Liveit is free, independent and built for one person at a time: no "
            "ads, no third-party analytics and no paid tier. Start a focus block "
            "and the extension keeps distracting sites out of the way until the "
            "timer ends. The Android app is coming later.",
        ),
        page_type="AboutPage",
        priority="0.7",
        changefreq="monthly",
    ),
    PublicPage(
        path="/privacy",
        title="Privacy Policy — Liveit",
        description=(
            "What Liveit records, why it records it, and the control you keep "
            "over your data."
        ),
        heading="Privacy Policy",
        body=(
            "Liveit records hostnames and minutes, not page content, full URLs, "
            "form data or credentials. Your data belongs to your account and can "
            "be exported or deleted at any time.",
        ),
        priority="0.5",
    ),
    PublicPage(
        path="/terms",
        title="Terms of Service — Liveit",
        description="The rules for using Liveit and its browser extension.",
        heading="Terms of Service",
        body=(
            "These terms describe acceptable use, browser permissions, focus "
            "mode, data ownership and the limits of the service.",
        ),
        priority="0.5",
    ),
    PublicPage(
        path="/cookies",
        title="Cookie Policy — Liveit",
        description=(
            "The two essential sign-in cookies Liveit uses, the local "
            "preferences it stores, and why there are no tracking cookies."
        ),
        heading="Cookie Policy",
        body=(
            "Liveit uses two essential cookies for sign-in and a few local "
            "preferences for your view. There are no analytics, advertising or "
            "cross-site tracking cookies.",
        ),
        priority="0.5",
    ),
    PublicPage(
        path="/data-deletion",
        title="Data Deletion — Liveit",
        description="How to export or delete your Liveit account data.",
        heading="Data Deletion",
        body=(
            "You can export your data as JSON from Settings, or request deletion "
            "of your account and its rows by email.",
        ),
        priority="0.4",
    ),
    PublicPage(
        path="/accessibility",
        title="Accessibility Statement — Liveit",
        description=(
            "Liveit aims to be usable with a keyboard, a screen reader and "
            "reduced-motion settings."
        ),
        heading="Accessibility Statement",
        body=(
            "Liveit targets keyboard operation, screen-reader labelling and "
            "reduced-motion support across the landing page and dashboard.",
        ),
        priority="0.4",
    ),
    PublicPage(
        path="/contact",
        title="Contact — Liveit",
        description="Who runs this Liveit instance, and how to reach them.",
        heading="Contact",
        body=(
            "Support, privacy, security and complaint contacts for the Liveit "
            "instance.",
        ),
        priority="0.4",
    ),
    PublicPage(
        path="/complaints",
        title="Complaints — Liveit",
        description="How to raise a complaint about Liveit and what happens next.",
        heading="Complaints",
        body=(
            "How to raise a complaint, what information to include, and the "
            "response timeline.",
        ),
        priority="0.3",
    ),
)

_FALLBACK_INDEX = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Liveit</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
"""

_dist_dir: Path | None = None
_index_cache: tuple[float, str] | None = None


def configure(dist_dir: Path | None) -> None:
    """Tell the renderer where the built ``index.html`` lives."""
    global _dist_dir, _index_cache
    _dist_dir = dist_dir
    _index_cache = None


def _index_html() -> str:
    """Return the built shell, cached until its mtime changes."""
    global _index_cache

    if _dist_dir is None:
        return _FALLBACK_INDEX

    index = _dist_dir / "index.html"
    try:
        mtime = index.stat().st_mtime
    except OSError:
        return _FALLBACK_INDEX

    if _index_cache is not None and _index_cache[0] == mtime:
        return _index_cache[1]

    try:
        content = index.read_text(encoding="utf-8")
    except OSError:
        return _FALLBACK_INDEX

    _index_cache = (mtime, content)
    return content


def app_shell_html() -> str:
    """The SPA shell for /app/* with account-gated pages marked noindex.

    The shared index.html carries index,follow plus a canonical link for the
    public landing page; serving that unchanged for /app contradicted the
    X-Robots-Tag header.
    """
    document = _index_html()
    document = re.sub(
        r'<meta\s+name="robots"\s+content="[^"]*"\s*/?>',
        '<meta name="robots" content="noindex,nofollow,noarchive" />',
        document,
        count=1,
    )
    document = re.sub(
        r'<link\s+rel="canonical"\s+href="[^"]*"\s*/?>',
        "",
        document,
        count=1,
    )
    document = re.sub(
        r'<meta\s+property="og:url"\s+content="[^"]*"\s*/?>',
        "",
        document,
        count=1,
    )
    return document


def base_url(request: Request) -> str:
    """Public origin for canonical URLs.

    Prefer an explicit setting so a spoofed ``Host`` header cannot poison the
    canonical link or sitemap. Fall back to the request origin in local dev.
    """
    configured = (
        os.getenv("PUBLIC_BASE_URL")
        or os.getenv("SITE_URL")
        or os.getenv("FRONTEND_URL")
        or ""
    ).strip().rstrip("/")
    # `FRONTEND_URL` is also used for local OAuth, so ignore loopback values:
    # a localhost canonical would be worse than trusting the request host.
    if configured and "localhost" not in configured and "127.0.0.1" not in configured:
        return configured
    origin = str(request.base_url).rstrip("/")
    # On the hosted app both hostnames answer; point both at the canonical
    # home so search engines index one copy.
    if origin in HOSTED_ORIGINS:
        return HOSTED_CANONICAL
    # In production, an unrecognised Host must not be echoed into the
    # canonical link, Open Graph URLs, robots Sitemap and sitemap <loc>: a
    # forgotten CNAME or an attacker A record pointed at the app's IP would
    # otherwise get the whole public site to vouch for that host. Only the
    # request origin is trusted when nothing is configured in development.
    if settings.is_prod:
        return HOSTED_CANONICAL
    return origin


def _page_url(page: PublicPage, base: str) -> str:
    return base + ("/" if page.path == "/" else page.path)


def _set(pattern: str, replacement: str, document: str) -> str:
    """Replace the first match, leaving the document alone when it is absent."""
    # A callable replacement keeps backslashes in the value literal instead
    # of letting re.sub read them as group references.
    return re.sub(pattern, lambda _match: replacement, document, count=1, flags=re.S)


def _json_ld(page: PublicPage, url: str) -> dict | list[dict]:
    site = base_url_from(url)
    organization = {
        "@type": "Organization",
        "name": APP_NAME,
        "url": site,
        "logo": f"{site}/favicon.svg",
        "sameAs": [ADDON_URL],
        "contactPoint": {
            "@type": "ContactPoint",
            "contactType": "customer support",
            "email": "crzyfprojects@gmail.com",
            "url": f"{site}/contact",
        },
    }
    if page.page_type == "SoftwareApplication":
        faq = {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            "mainEntity": [
                {
                    "@type": "Question",
                    "name": question,
                    "acceptedAnswer": {
                        "@type": "Answer",
                        "text": answer,
                    },
                }
                for question, answer in LANDING_FAQ
            ],
        }
        return [
            {
                "@context": "https://schema.org",
                "@type": "SoftwareApplication",
                "name": APP_NAME,
                "alternateName": "Liveit screen time tracker",
                "url": url,
                "description": page.description,
                "applicationCategory": "ProductivityApplication",
                "operatingSystem": "ChromeOS, Windows, macOS, Linux",
                "browserRequirements": (
                    "Chrome, Edge or Firefox with extension support"
                ),
                "isAccessibleForFree": True,
                "downloadUrl": ADDON_URL,
                "image": f"{site}/tour-browser.png",
                "offers": {
                    "@type": "Offer",
                    "price": "0",
                    "priceCurrency": "USD",
                },
                "publisher": organization,
            },
            {
                "@context": "https://schema.org",
                "@type": "WebSite",
                "name": APP_NAME,
                "alternateName": [
                    "Liveit app",
                    "Liveit screen time tracker",
                    "Liveit focus app",
                ],
                "url": site,
                "description": page.description,
                "inLanguage": "en",
                "publisher": organization,
            },
            {"@context": "https://schema.org", **organization},
            faq,
        ]
    if page.page_type == "AboutPage":
        return {
            "@context": "https://schema.org",
            "@type": "AboutPage",
            "name": page.title,
            "headline": page.heading,
            "description": page.description,
            "url": url,
            "isPartOf": {"@type": "WebSite", "name": APP_NAME, "url": site},
            "about": organization,
        }
    return {
        "@context": "https://schema.org",
        "@type": page.page_type,
        "name": page.title,
        "headline": page.heading,
        "description": page.description,
        "url": url,
        "isPartOf": {
            "@type": "WebSite",
            "name": APP_NAME,
            "url": site,
        },
    }


def base_url_from(url: str) -> str:
    """Strip a page path from a canonical URL without extra dependencies."""
    marker = "://"
    if marker not in url:
        return url
    scheme, rest = url.split(marker, 1)
    host = rest.split("/", 1)[0]
    return f"{scheme}://{host}"


def _noscript(page: PublicPage, base: str) -> str:
    heading = html.escape(page.heading)
    paragraphs = "".join(
        f"<p>{html.escape(paragraph)}</p>" for paragraph in page.body
    )
    links = "".join(
        f'<li><a href="{html.escape(_page_url(other, base))}">'
        f"{html.escape(other.heading)}</a></li>"
        for other in PUBLIC_PAGES
        if other.path != "/"
    )
    sign_in = (
        f'<p><a href="{html.escape(base)}/app">Open the dashboard</a></p>'
        if page.path == "/"
        else ""
    )
    return (
        '<noscript><main class="seo-fallback">'
        f"<h1>{heading}</h1>{paragraphs}{sign_in}"
        f"<nav aria-label=\"Public pages\"><ul>{links}</ul></nav>"
        "</main></noscript>"
    )


def render(page: PublicPage, request: Request) -> str:
    """Return the built shell with route-specific, crawlable markup."""
    base = base_url(request)
    url = _page_url(page, base)
    title = html.escape(page.title, quote=True)
    description = html.escape(page.description, quote=True)
    document = _index_html()

    document = _set(r"<title>.*?</title>", f"<title>{title}</title>", document)
    document = _set(
        r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
        f'<meta name="description" content="{description}" />',
        document,
    )
    document = _set(
        r'<link\s+rel="canonical"\s+href="[^"]*"\s*/?>',
        f'<link rel="canonical" href="{html.escape(url, quote=True)}" />',
        document,
    )

    def set_content(pattern: str, value: str, document: str) -> str:
        """Swap the content attribute of an existing tag, or add the tag."""
        escaped = html.escape(value, quote=True)
        match = re.search(pattern, document, flags=re.S)
        if match:
            tag = re.sub(
                r'content="[^"]*"',
                lambda _match: f'content="{escaped}"',
                match.group(0),
                count=1,
            )
            return document[: match.start()] + tag + document[match.end() :]
        attribute = "property" if "og:" in pattern else "name"
        key = re.search(r'"((?:og|twitter):[a-z]+)"', pattern)
        if key is None:
            return document
        tag = f'<meta {attribute}="{key.group(1)}" content="{escaped}" />'
        return document.replace("</head>", f"{tag}</head>", 1)

    for pattern, value in (
        (r'<meta\s+property="og:url"\s+content="[^"]*"\s*/?>', url),
        (r'<meta\s+property="og:title"\s+content="[^"]*"\s*/?>', page.title),
        (
            r'<meta\s+property="og:description"\s+content="[^"]*"\s*/?>',
            page.description,
        ),
        (r'<meta\s+name="twitter:title"\s+content="[^"]*"\s*/?>', page.title),
        (
            r'<meta\s+name="twitter:description"\s+content="[^"]*"\s*/?>',
            page.description,
        ),
        (
            r'<meta\s+property="og:image"\s+content="[^"]*"\s*/?>',
            f"{base}/tour-browser.png",
        ),
        (
            r'<meta\s+name="twitter:image"\s+content="[^"]*"\s*/?>',
            f"{base}/tour-browser.png",
        ),
    ):
        document = set_content(pattern, value, document)

    # Search Console / Bing Webmaster verification tokens. Both services also
    # support DNS verification, but a meta tag is the fastest path when the
    # deployment environment already manages secrets.
    for env_name, meta_name in (
        ("GOOGLE_SITE_VERIFICATION", "google-site-verification"),
        ("BING_SITE_VERIFICATION", "msvalidate.01"),
    ):
        token = os.getenv(env_name, "").strip()
        if token:
            escaped = html.escape(token, quote=True)
            document = document.replace(
                "</head>",
                f'<meta name="{meta_name}" content="{escaped}" /></head>',
                1,
            )

    structured = _json_ld(page, url)
    items = structured if isinstance(structured, list) else [structured]
    scripts = ""
    for item in items:
        payload = json.dumps(item, ensure_ascii=False)
        # A literal </script> inside JSON would close the tag early.
        payload = payload.replace("</", "<\\/")
        scripts += (
            f'<script type="application/ld+json">{payload}</script>'
        )
    document = document.replace("</head>", f"{scripts}</head>", 1)

    if '<div id="root"></div>' in document:
        document = document.replace(
            '<div id="root"></div>',
            f'<div id="root"></div>{_noscript(page, base)}',
            1,
        )
    else:
        document = document.replace(
            "</body>", f"{_noscript(page, base)}</body>", 1
        )

    return document


def security_txt(request: Request) -> str:
    base = base_url(request)
    return (
        "Contact: mailto:crzyfprojects@gmail.com\n"
        "Expires: 2027-12-31T23:59:59.000Z\n"
        "Preferred-Languages: en\n"
        f"Canonical: {base}/.well-known/security.txt\n"
        f"Policy: {base}/contact\n"
    )


def robots_txt(request: Request) -> str:
    base = base_url(request)
    return (
        "User-agent: *\n"
        "Allow: /\n"
        "Disallow: /app\n"
        "Disallow: /app/\n"
        "Disallow: /api/\n"
        "Disallow: /ready\n"
        "\n"
        f"Sitemap: {base}/sitemap.xml\n"
    )


def _last_modified() -> str:
    """The build date of the served HTML, not the date of the sitemap request.

    Stamping every request with today's date told crawlers the whole site
    changed daily, which makes ``lastmod`` noise and weakens its signal.
    """
    if _dist_dir is not None:
        try:
            stamp = (_dist_dir / "index.html").stat().st_mtime
            # UTC: the calendar day must not flip based on the web process's
            # local timezone.
            return datetime.fromtimestamp(stamp, tz=timezone.utc).date().isoformat()
        except OSError:
            pass
    return datetime.now(timezone.utc).date().isoformat()


def sitemap_xml(request: Request) -> str:
    base = base_url(request)
    lastmod = _last_modified()
    entries = "".join(
        "  <url>\n"
        f"    <loc>{html.escape(_page_url(page, base))}</loc>\n"
        f"    <lastmod>{lastmod}</lastmod>\n"
        f"    <changefreq>{page.changefreq}</changefreq>\n"
        f"    <priority>{page.priority}</priority>\n"
        "  </url>\n"
        for page in PUBLIC_PAGES
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f"{entries}"
        "</urlset>\n"
    )
