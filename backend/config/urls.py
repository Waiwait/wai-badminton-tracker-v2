from django.conf import settings
from django.contrib import admin
from django.http import Http404, HttpResponse
from django.urls import path, re_path

from tracker.models import Session

from .api import api
from .og import build_session_page_meta, inject_meta_tags
from .og_image import render_session_card_png


def session_og_image(request, session_uuid):
    session = Session.objects.select_related("club").filter(uuid=session_uuid).first()
    if session is None:
        raise Http404("Session not found")
    png_bytes = render_session_card_png(session)
    response = HttpResponse(png_bytes, status=200, content_type="image/png")
    response["Cache-Control"] = "public, max-age=3600"
    return response


def spa_fallback(request, *args, **kwargs):
    index_path = settings.FRONTEND_DIST_DIR / "index.html"
    if index_path.exists():
        html_content = index_path.read_text(encoding="utf-8")
        meta = build_session_page_meta(request)
        if meta is not None:
            html_content = inject_meta_tags(html_content, meta)
        return HttpResponse(html_content, status=200, content_type="text/html; charset=utf-8")
    return HttpResponse(
        "Frontend not built yet. Run Vite dev server (`npm run dev`) or `npm run build`.",
        status=200,
        content_type="text/plain",
    )


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", api.urls),
    path("og/session/<uuid:session_uuid>.png", session_og_image, name="session_og_image"),
    re_path(r"^(?!api/|admin/|static/|og/).*$", spa_fallback, name="spa_fallback"),
]
