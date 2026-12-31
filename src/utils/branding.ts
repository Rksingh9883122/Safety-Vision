/**
 * Replaces legacy internal engine labels with the customer-facing "Safe Vision" brand name
 * so historical Firestore records and summaries stay consistent across the UI.
 */
export function maskEngineLabel(value: string | undefined | null): string {
  if (!value) return 'Safe Vision';
  return value
    .replace(/SafetyVision[-_\s]*YOLO(?:v?\d+x?)?[-_\s]*PPE/gi, 'Safe Vision PPE')
    .replace(/safety_vision_yolov\d+x?_ppe/gi, 'safe_vision_ppe')
    .replace(/YOLO\s*26\s*n?/gi, 'Safe Vision')
    .replace(/YOLOv?\d+x?/gi, 'Safe Vision')
    .replace(/\byolo\b/gi, 'Safe Vision')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
