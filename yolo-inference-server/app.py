import base64
import hmac
import io
import os
import re
from typing import List, Literal, Optional, Tuple

from fastapi import FastAPI, Header, HTTPException
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from ultralytics import YOLO

MODEL_PATH = os.environ.get("YOLO_MODEL_PATH", "/app/models/yolo26n.pt")
EXPECTED_API_KEY = os.environ.get("YOLO_INFERENCE_API_KEY", "").strip()
MAX_FRAMES = 6
MAX_IMAGE_BYTES = 12 * 1024 * 1024  # 12 MB decoded per frame

# Lazy-loaded singleton model so /health responds immediately while booting
_model: Optional[YOLO] = None


def get_model() -> YOLO:
    global _model
    if _model is None:
        if not os.path.isfile(MODEL_PATH):
            raise RuntimeError(
                f"YOLO weights file not found at {MODEL_PATH}. "
                "Place yolo26n.pt in /app/models/yolo26n.pt or set YOLO_MODEL_PATH."
            )
        _model = YOLO(MODEL_PATH)
    return _model


app = FastAPI(title="Safety Vision YOLO 26 Inference Server", version="1.0.0")


class FrameInput(BaseModel):
    mimeType: str = Field(default="image/jpeg", max_length=64)
    dataBase64: str = Field(..., min_length=1)
    timestampSec: float = Field(default=0.0, ge=0.0)


class PredictRequest(BaseModel):
    fileName: str = Field(default="uploaded-media", max_length=180)
    mediaKind: Literal["image", "video"] = "image"
    modelName: str = Field(default="yolo26n", max_length=120)
    minConfidence: float = Field(default=0.7, ge=0.05, le=1.0)
    frames: List[FrameInput] = Field(..., min_length=1, max_length=MAX_FRAMES)


class DetectionItem(BaseModel):
    ppeType: str
    status: Literal["compliant", "violation"]
    confidence: float
    subject: str
    notes: str
    frameTimestampSec: float
    bboxX: float
    bboxY: float
    bboxW: float
    bboxH: float


VIOLATION_PREFIX_RE = re.compile(
    r"^(no[\s_\-]?|without[\s_\-]?|missing[\s_\-]?|non[\s_\-]?)", re.IGNORECASE
)


def map_label_to_ppe(raw_label: str) -> Optional[Tuple[str, Literal["compliant", "violation"]]]:
    """Map YOLO class names (compliant or violation variants) to Safety Vision PPE classes."""
    text = raw_label.strip().lower()
    is_violation = bool(VIOLATION_PREFIX_RE.search(text))
    cleaned = VIOLATION_PREFIX_RE.sub("", text)
    status: Literal["compliant", "violation"] = "violation" if is_violation else "compliant"

    if any(k in cleaned for k in ("hardhat", "hard hat", "helmet", "cap")):
        return ("Hardhat", status)
    if any(k in cleaned for k in ("vest", "high-vis", "highvis", "hi-vis", "hivis", "jacket")):
        return ("High-Vis Vest", status)
    if any(k in cleaned for k in ("goggle", "glass", "eyewear", "visor", "shield")):
        return ("Safety Goggles", status)
    if "glove" in cleaned:
        return ("Gloves", status)
    if any(k in cleaned for k in ("boot", "shoe", "footwear")):
        return ("Safety Boots", status)
    if any(k in cleaned for k in ("respirator", "mask")):
        return ("Respirator", status)
    return None


def verify_api_key(authorization: Optional[str], x_api_key: Optional[str]) -> None:
    if not EXPECTED_API_KEY:
        return
    provided = ""
    if x_api_key:
        provided = x_api_key.strip()
    elif authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()
    if not provided or not hmac.compare_digest(provided, EXPECTED_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing inference API key.")


def decode_frame_image(data_b64: str) -> Image.Image:
    payload = data_b64.split(",", 1)[1] if "," in data_b64 else data_b64
    if len(payload) > (MAX_IMAGE_BYTES * 4) // 3 + 16:
        raise HTTPException(status_code=413, detail="Frame payload exceeds maximum allowed size.")
    try:
        raw_bytes = base64.b64decode(payload, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 image frame.") from exc
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Decoded frame exceeds size limit.")
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            return img.convert("RGB")
    except (UnidentifiedImageError, OSError) as exc:
        raise HTTPException(status_code=400, detail="Unable to decode image frame.") from exc


@app.get("/health")
def health():
    return {
        "status": "ok",
        "modelPathExists": os.path.isfile(MODEL_PATH),
        "authEnabled": bool(EXPECTED_API_KEY),
    }


@app.post("/predict")
def predict(
    req: PredictRequest,
    authorization: Optional[str] = Header(default=None),
    x_api_key: Optional[str] = Header(default=None),
):
    verify_api_key(authorization, x_api_key)

    try:
        model = get_model()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    detections: List[DetectionItem] = []
    conf_thresh = max(0.05, min(1.0, float(req.minConfidence)))

    for frame in req.frames[:MAX_FRAMES]:
        img = decode_frame_image(frame.dataBase64)
        width, height = img.size
        if width <= 0 or height <= 0:
            continue

        results = model.predict(source=img, conf=conf_thresh, verbose=False)
        for res in results:
            boxes = res.boxes
            if boxes is None:
                continue
            names = res.names or {}
            xyxy_list = boxes.xyxy.cpu().tolist()
            conf_list = boxes.conf.cpu().tolist()
            cls_list = boxes.cls.cpu().tolist()

            for idx, (xyxy, conf, cls_id) in enumerate(zip(xyxy_list, conf_list, cls_list)):
                raw_label = str(names.get(int(cls_id), f"class_{int(cls_id)}"))
                mapped = map_label_to_ppe(raw_label)
                if not mapped:
                    continue
                ppe_type, status = mapped

                x1, y1, x2, y2 = xyxy
                bx = max(0.0, min(0.985, x1 / width))
                by = max(0.0, min(0.985, y1 / height))
                bw = max(0.015, min(0.99 - bx, (x2 - x1) / width))
                bh = max(0.015, min(0.99 - by, (y2 - y1) / height))

                detections.append(
                    DetectionItem(
                        ppeType=ppe_type,
                        status=status,
                        confidence=round(float(conf), 2),
                        subject=f"Worker #{idx + 1}",
                        notes=(
                            f"Missing {ppe_type} detected ({raw_label})."
                            if status == "violation"
                            else f"{ppe_type} detected ({raw_label})."
                        )[:240],
                        frameTimestampSec=round(float(frame.timestampSec), 2),
                        bboxX=round(bx, 4),
                        bboxY=round(by, 4),
                        bboxW=round(bw, 4),
                        bboxH=round(bh, 4),
                    )
                )

    violations = sum(1 for d in detections if d.status == "violation")
    summary = (
        f"YOLO 26 inspection complete across {len(req.frames)} frame(s): "
        f"{len(detections)} detection(s) ≥{int(round(conf_thresh * 100))}% "
        f"({violations} violation(s))."
    )
    return {"summary": summary, "detections": [d.model_dump() for d in detections]}
