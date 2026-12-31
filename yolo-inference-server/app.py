import base64
import hmac
import io
import os
import re
from typing import Dict, List, Literal, Optional, Tuple

from fastapi import FastAPI, Header, HTTPException, Query
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from ultralytics import YOLO

def resolve_model_path() -> str:
    explicit = os.environ.get("YOLO_MODEL_PATH", "").strip()
    if explicit:
        return explicit
    for candidate in ("/app/models/best.pt", "/app/models/yolo26n.pt"):
        if os.path.isfile(candidate):
            return candidate
    return "/app/models/best.pt"


MODEL_PATH = resolve_model_path()
EXPECTED_API_KEY = os.environ.get("YOLO_INFERENCE_API_KEY", "").strip()
INFER_IMGSZ = max(320, min(1280, int(os.environ.get("YOLO_IMGSZ", "960") or "960")))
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
                "Place best.pt or yolo26n.pt in /app/models/ or set YOLO_MODEL_PATH."
            )
        _model = YOLO(MODEL_PATH)
    return _model


app = FastAPI(title="Safe Vision Inference Server", version="1.1.0")


class FrameInput(BaseModel):
    mimeType: str = Field(default="image/jpeg", max_length=64)
    dataBase64: str = Field(..., min_length=1)
    timestampSec: float = Field(default=0.0, ge=0.0)


class PredictRequest(BaseModel):
    fileName: str = Field(default="uploaded-media", max_length=180)
    mediaKind: Literal["image", "video"] = "image"
    modelName: str = Field(default="safe-vision", max_length=120)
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


VIOLATION_RE = re.compile(
    r"(^|[\s_\-])(no|without|missing|non|not[\s_\-]?wearing|bare)([\s_\-]|$)",
    re.IGNORECASE,
)

# Guard against general-purpose COCO labels that accidentally contain PPE substrings
NON_PPE_EXCLUSIONS = {
    "baseball glove",
    "baseball bat",
    "wine glass",
    "drinking glass",
    "bottle cap",
    "lens cap",
    "swimming cap",
    "life jacket",
    "lifejacket",
}


def map_label_to_ppe(raw_label: str) -> Optional[Tuple[str, Literal["compliant", "violation"]]]:
    """Map YOLO class names (compliant or violation variants) to Safety Vision PPE classes."""
    text = raw_label.strip().lower()
    if not text or text in NON_PPE_EXCLUSIONS:
        return None
    normalized = re.sub(r"[_\-]+", " ", text).strip()
    if normalized in NON_PPE_EXCLUSIONS:
        return None

    is_violation = bool(VIOLATION_RE.search(text))
    cleaned = re.sub(
        r"\b(no|without|missing|non|not wearing|bare)\b", " ", normalized
    ).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    status: Literal["compliant", "violation"] = "violation" if is_violation else "compliant"

    if any(k in cleaned for k in ("hardhat", "hard hat", "helmet", "safety cap", "bump cap")):
        return ("Hardhat", status)
    if cleaned == "head" and is_violation:
        return ("Hardhat", "violation")
    if any(
        k in cleaned
        for k in (
            "vest",
            "high vis",
            "highvis",
            "hi vis",
            "hivis",
            "reflective jacket",
            "safety jacket",
            "fluorescent",
        )
    ):
        return ("High-Vis Vest", status)
    if any(
        k in cleaned
        for k in (
            "goggle",
            "safety glass",
            "protective glass",
            "eyewear",
            "eye protection",
            "face shield",
            "welding shield",
            "visor",
        )
    ):
        return ("Safety Goggles", status)
    if any(k in cleaned for k in ("glove", "hand protection")):
        return ("Gloves", status)
    if any(
        k in cleaned
        for k in (
            "boot",
            "safety shoe",
            "steel toe",
            "work shoe",
            "protective shoe",
            "footwear",
        )
    ):
        return ("Safety Boots", status)
    if any(
        k in cleaned
        for k in ("respirator", "face mask", "dust mask", "safety mask", "n95", "kn95", "mask")
    ):
        return ("Respirator", status)
    return None


def inspect_model_classes(model: YOLO) -> Tuple[List[str], bool]:
    raw_names = getattr(model, "names", None) or {}
    if isinstance(raw_names, dict):
        ordered: List[str] = [str(raw_names[k]) for k in sorted(raw_names.keys())]
    elif isinstance(raw_names, (list, tuple)):
        ordered = [str(n) for n in raw_names]
    else:
        ordered = []
    has_ppe = any(map_label_to_ppe(label) is not None for label in ordered)
    return ordered, has_ppe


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
def health(details: bool = Query(default=False)):
    info: Dict[str, object] = {
        "status": "ok",
        "modelFile": os.path.basename(MODEL_PATH),
        "modelPathExists": os.path.isfile(MODEL_PATH),
        "availableModels": (
            sorted(f for f in os.listdir("/app/models") if f.endswith(".pt"))
            if os.path.isdir("/app/models")
            else []
        ),
        "authEnabled": bool(EXPECTED_API_KEY),
        "modelLoaded": _model is not None,
    }
    if details and os.path.isfile(MODEL_PATH):
        try:
            model = get_model()
            classes, has_ppe = inspect_model_classes(model)
            info["modelLoaded"] = True
            info["classCount"] = len(classes)
            info["hasPpeClasses"] = has_ppe
            info["modelClasses"] = classes[:100]
        except Exception as exc:
            info["loadError"] = str(exc)[:240]
    elif _model is not None:
        classes, has_ppe = inspect_model_classes(_model)
        info["classCount"] = len(classes)
        info["hasPpeClasses"] = has_ppe
        info["modelClasses"] = classes[:100]
    return info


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

    model_classes, has_ppe_classes = inspect_model_classes(model)
    detections: List[DetectionItem] = []
    conf_thresh = max(0.05, min(1.0, float(req.minConfidence)))
    scan_conf = min(conf_thresh, 0.25)

    raw_detection_count = 0
    person_count = 0
    below_threshold_count = 0
    max_ppe_conf = 0.0
    unmapped_labels: List[str] = []
    seen_unmapped = set()

    for frame in req.frames[:MAX_FRAMES]:
        img = decode_frame_image(frame.dataBase64)
        width, height = img.size
        if width <= 0 or height <= 0:
            continue

        results = model.predict(
            source=img,
            imgsz=INFER_IMGSZ,
            conf=scan_conf,
            iou=0.45,
            max_det=300,
            verbose=False,
        )
        for res in results:
            boxes = res.boxes
            if boxes is None:
                continue
            names = res.names or {}
            xyxy_list = boxes.xyxy.cpu().tolist()
            conf_list = boxes.conf.cpu().tolist()
            cls_list = boxes.cls.cpu().tolist()

            for idx, (xyxy, conf, cls_id) in enumerate(zip(xyxy_list, conf_list, cls_list)):
                raw_detection_count += 1
                conf_val = float(conf)
                raw_label = str(names.get(int(cls_id), f"class_{int(cls_id)}"))
                if raw_label.strip().lower() == "person" and conf_val >= 0.35:
                    person_count += 1
                mapped = map_label_to_ppe(raw_label)
                if not mapped:
                    if raw_label not in seen_unmapped and len(unmapped_labels) < 20:
                        seen_unmapped.add(raw_label)
                        unmapped_labels.append(raw_label)
                    continue

                if conf_val > max_ppe_conf:
                    max_ppe_conf = conf_val
                if conf_val < conf_thresh:
                    below_threshold_count += 1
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
                        confidence=round(conf_val, 2),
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
    thresh_pct = int(round(conf_thresh * 100))

    if not has_ppe_classes:
        sample = ", ".join(model_classes[:8]) or "none"
        summary = (
            f"Uploaded {os.path.basename(MODEL_PATH)} has no PPE classes ({len(model_classes)} general class(es), "
            f"e.g. {sample}). Upload PPE-trained weights (hardhat, vest, goggles, gloves, boots, mask) "
            f"or enable GEMINI_API_KEY fallback."
        )
    elif len(detections) == 0 and below_threshold_count > 0:
        summary = (
            f"Safe Vision found {below_threshold_count} PPE detection(s) below the {thresh_pct}% threshold "
            f"(highest: {int(round(max_ppe_conf * 100))}%; {person_count} person box(es) seen). "
            f"None qualified ≥{thresh_pct}%."
        )
    elif len(detections) == 0 and unmapped_labels:
        summary = (
            f"Safe Vision detected {raw_detection_count} object(s) ({person_count} person box(es); "
            f"other labels: {', '.join(unmapped_labels[:6])}) and 0 PPE detections ≥{thresh_pct}%."
        )
    else:
        summary = (
            f"Safe Vision inspection complete across {len(req.frames)} frame(s): "
            f"{len(detections)} detection(s) ≥{thresh_pct}% ({violations} violation(s))"
            + (f" · {below_threshold_count} below threshold" if below_threshold_count > 0 else "")
            + "."
        )

    return {
        "summary": summary,
        "detections": [d.model_dump() for d in detections],
        "modelFile": os.path.basename(MODEL_PATH),
        "imgsz": INFER_IMGSZ,
        "hasPpeClasses": has_ppe_classes,
        "classCount": len(model_classes),
        "personCount": person_count,
        "modelClasses": model_classes[:30],
        "rawDetectionCount": raw_detection_count,
        "belowThresholdCount": below_threshold_count,
        "unmappedLabels": unmapped_labels,
    }
