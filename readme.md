# bosko-video Lambda

> ⚠️ **Legacy / superseded.** This was the **first iteration** of Bosko Files' video step: a standalone AWS Lambda that only rendered the video. Its ffmpeg logic now lives inside [**bosko-publish**](https://github.com/josepruizpons/bosko-publish) (`src/lib/video.ts`), which renders the video inline as part of the full publish pipeline. This repo is kept as part of the project's **development history** and is no longer the active path.

Genera vídeos (imagen estática + audio, o vídeo en loop + audio) en AWS Lambda usando ffmpeg.

## Despliegue de cambios

### 0. Docker sin sudo (solo la primera vez)

```bash
sudo usermod -aG docker $USER
newgrp docker
```

### 1. Build de la imagen

Desde la carpeta del proyecto (donde está el `Dockerfile`):

```bash
docker build -t bosko-video:latest .
```

### 2. Login en ECR

```bash
aws ecr get-login-password --region eu-west-3 --profile bosko \
  | docker login --username AWS --password-stdin 178042202408.dkr.ecr.eu-west-3.amazonaws.com
```

### 3. Tag + push a ECR

```bash
docker tag bosko-video:latest 178042202408.dkr.ecr.eu-west-3.amazonaws.com/bosko-video:latest
docker push 178042202408.dkr.ecr.eu-west-3.amazonaws.com/bosko-video:latest
```

### 4. Actualizar la función Lambda

**Importante:** push a ECR NO actualiza el Lambda automáticamente. Hay que forzar el update para que coja la nueva imagen:

```bash
aws lambda update-function-code \
  --function-name bosko-video \
  --image-uri 178042202408.dkr.ecr.eu-west-3.amazonaws.com/bosko-video:latest \
  --profile bosko \
  --region eu-west-3
```

El update tarda unos segundos. Para esperar a que termine:

```bash
until [ "$(aws lambda get-function --function-name bosko-video --region eu-west-3 --profile bosko --query 'Configuration.LastUpdateStatus' --output text)" = "Successful" ]; do sleep 3; done
```

## Probar el Lambda

### Vídeo en loop + beat por encima

```bash
cat > /tmp/payload.json <<'EOF'
{
  "audioS3Key": "beats/1772804099780_output.wav",
  "imageS3Key": "video_loops/1778786535619_Telfast Video 10s (Man) [5QsHXlzGLcc].mp4",
  "fileName": "mi-video-prueba",
  "is_video": true
}
EOF

aws lambda invoke \
  --function-name bosko-video \
  --region eu-west-3 \
  --profile bosko \
  --cli-binary-format raw-in-base64-out \
  --payload file:///tmp/payload.json \
  --cli-read-timeout 600 \
  /tmp/lambda-response.json && cat /tmp/lambda-response.json
```

### Imagen estática + audio (comportamiento original)

Omite `is_video` o ponlo a `false`:

```json
{
  "audioS3Key": "beats/1772804099780_output.wav",
  "imageS3Key": "thumbnails/images.png",
  "fileName": "mi-video-prueba",
  "is_video": false
}
```

El resultado se sube a `s3://bosko-bucket/yt-videos/<fileName>.mp4`.

---

## 🗺️ The Bosko Files ecosystem

A portfolio project split into five repositories:

| Repo | Role |
|------|------|
| [bosko-landing](https://github.com/josepruizpons/bosko-landing) | Marketing landing page + waitlist capture |
| [bosko](https://github.com/josepruizpons/bosko) | Web app (SPA) where beatmakers manage & publish tracks |
| [bosko-api](https://github.com/josepruizpons/bosko_api) | Backend API — auth, DB, orchestration, real-time events |
| [bosko-publish](https://github.com/josepruizpons/bosko-publish) | AWS Lambda — full publish pipeline (BeatStars → **video** → YouTube) |
| **bosko-video** ← *you are here* | 🧪 *Legacy* — original standalone video-rendering Lambda, now folded into `bosko-publish` |

```
  visitors ─► bosko-landing ──(waitlist)──► bosko-api
                                               ▲
  users ─────► bosko (web app) ◄──REST + socket.io──┘
                                               │ async invoke
                                               ▼
                                         bosko-publish
                                 (BeatStars → video → YouTube → S3)

  🧪 bosko-video (this repo) — earlier standalone version of the video step,
     superseded by bosko-publish's inline ffmpeg rendering.
```
