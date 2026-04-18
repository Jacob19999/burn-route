from fastapi import FastAPI

app = FastAPI(title="triaggent-routing", version="0.1.0")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "triaggent-routing"}


# OSRM ground + HEMS air implementations land Hour 6-9.
