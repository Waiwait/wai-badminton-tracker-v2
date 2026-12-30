from ninja import NinjaAPI

from accounts.api import router as accounts_router
from tracker.api import router as tracker_router

api = NinjaAPI(
    title="Wai Badminton Tracker v2 API",
    version="0.1.0",
)


@api.get("/health", tags=["system"])
def health(request):
    return {"status": "ok"}


api.add_router("/accounts", accounts_router, tags=["accounts"])
api.add_router("/tracker", tracker_router, tags=["tracker"])
