from django.conf import settings
from django.contrib import admin
from django.http import HttpResponse
from django.urls import path, re_path
from django.views.generic import TemplateView

from .api import api


def spa_fallback(request, *args, **kwargs):
    index_path = settings.FRONTEND_DIST_DIR / "index.html"
    if index_path.exists():
        return TemplateView.as_view(template_name="index.html")(request)
    return HttpResponse(
        "Frontend not built yet. Run Vite dev server (`npm run dev`) or `npm run build`.",
        status=200,
        content_type="text/plain",
    )


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", api.urls),
    re_path(r"^(?!api/|admin/|static/).*$", spa_fallback, name="spa_fallback"),
]
