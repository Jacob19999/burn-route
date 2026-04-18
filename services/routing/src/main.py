from fastapi import FastAPI

app = FastAPI(title="burnroute-routing", version="0.1.0")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "burnroute-routing"}


# OSRM ground + HEMS air implementations land Hour 6-9.
