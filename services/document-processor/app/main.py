from fastapi import FastAPI

app = FastAPI(title="Agent Runtime Document Processor", version="0.1.0")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
