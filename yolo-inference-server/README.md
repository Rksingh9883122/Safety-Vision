# Safety Vision — YOLO 26 Inference Server

Ready-to-deploy FastAPI + Ultralytics microservice for running your own `yolo26n.pt` weights and connecting them directly to Safety Vision's `/api/predict-ppe` route.

## 1. Place your weights file
Put your trained weights at:
```text
yolo-inference-server/models/yolo26n.pt
```

## 2. Deploy to Google Cloud Run
Run from inside the `yolo-inference-server` directory:
```bash
cd yolo-inference-server
gcloud run deploy safety-vision-yolo26 \
  --source . \
  --project gen-lang-client-0983764067 \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --cpu 2 \
  --memory 2Gi \
  --port 8080 \
  --set-env-vars YOLO_INFERENCE_API_KEY="YOUR_RANDOM_SECRET"
```
Cloud Run prints a service URL like `https://safety-vision-yolo26-xxxxx.asia-southeast1.run.app`.

## 3. Connect to Safety Vision
Set these two server-side environment variables in Safety Vision (Settings → Secrets or Cloud Run Variables & Secrets):
- `YOLO_INFERENCE_URL` = `https://safety-vision-yolo26-xxxxx.asia-southeast1.run.app/predict`
- `YOLO_INFERENCE_API_KEY` = `YOUR_RANDOM_SECRET`

Once set, Safety Vision automatically routes uploaded images/video frames to your real `yolo26n.pt` server first and falls back to cloud vision only if the server is offline or busy.
