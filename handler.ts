import fs from "fs";
import path from "path";
import ffmpeg, { type FfprobeData } from "fluent-ffmpeg";
import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import type { Handler } from "aws-lambda";

ffmpeg.setFfmpegPath("/opt/bin/ffmpeg");

const s3 = new S3Client({ region: "eu-west-3" });
const BUCKET_NAME = "bosko-bucket";
const S3_PREFIX = "yt-videos/";

interface LambdaEvent {
  audioS3Key: string;
  imageS3Key: string;
  fileName: string;
  is_video?: boolean;
}

interface LambdaResult {
  statusCode: number;
  body: { key: string } | string;
}

// Descargar archivo S3 → Buffer
async function downloadFromS3(key: string): Promise<Buffer> {
  const command = new GetObjectCommand({
    Bucket: BUCKET_NAME,
    Key: key
  });

  const response = await s3.send(command);

  const chunks: Buffer[] = [];
  const body = response.Body as AsyncIterable<Uint8Array>;
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks);
}

// Generar video — soporta imagen estática, GIF y video corto (siempre loop)
async function generateVideo(
  audioBuffer: Buffer,
  visualBuffer: Buffer,
  options: { is_video?: boolean } = {}
): Promise<Buffer> {
  const { is_video = false } = options;
  const tempDir = "/tmp";

  const ts = Date.now();
  const audioPath = path.join(tempDir, `audio-${ts}.wav`);
  const visualExt = is_video ? "mp4" : "jpg";
  const visualPath = path.join(tempDir, `visual-${ts}.${visualExt}`);
  const outputPath = path.join(tempDir, `video-${ts}.mp4`);

  fs.writeFileSync(audioPath, audioBuffer);
  fs.writeFileSync(visualPath, visualBuffer);

  // Obtener duración del audio para limitar el output cuando hay video
  await new Promise<number>((resolve, reject) => {
    ffmpeg.ffprobe(audioPath, (err: Error | null, metadata: FfprobeData) => {
      if (err) return reject(err);
      resolve(metadata.format.duration ?? 0);
    });
  });

  const scaleFilter =
    "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black";

  await new Promise<void>((resolve, reject) => {
    const cmd = ffmpeg();

    if (is_video) {
      // Clip en bucle hasta que acabe el audio
      cmd
        .input(visualPath)
        .inputOptions(["-stream_loop -1"])
        .input(audioPath)
        .videoCodec("libx264")
        .audioCodec("aac")
        .audioBitrate("192k")
        .outputOptions([
          "-shortest",
          "-map 0:v:0",
          "-map 1:a:0",
          "-pix_fmt yuv420p",
          "-preset ultrafast",
          "-tune zerolatency",
          "-threads 0",
          `-vf ${scaleFilter}`,
          "-r 30",
        ]);
    } else {
      // Imagen estática — comportamiento original
      cmd
        .input(visualPath)
        .inputOptions(["-loop 1"])
        .input(audioPath)
        .videoCodec("libx264")
        .audioCodec("aac")
        .audioBitrate("192k")
        .outputOptions([
          "-tune stillimage",
          "-shortest",
          "-pix_fmt yuv420p",
          "-r 1",
          "-preset veryfast",
          `-vf ${scaleFilter}`,
        ]);
    }

    cmd
      .save(outputPath)
      .on("end", () => resolve())
      .on("error", reject);
  });

  const buffer = fs.readFileSync(outputPath);

  try { fs.unlinkSync(audioPath); } catch { /* ignorar */ }
  try { fs.unlinkSync(visualPath); } catch { /* ignorar */ }
  try { fs.unlinkSync(outputPath); } catch { /* ignorar */ }

  return buffer;
}

// Lambda handler
export const lambdaHandler: Handler<LambdaEvent, LambdaResult> = async (event) => {
  try {
    const {
      audioS3Key,
      imageS3Key,
      fileName,
      is_video = false,
    } = event;

    const audioBuffer = await downloadFromS3(audioS3Key);
    const visualBuffer = await downloadFromS3(imageS3Key);

    const videoBuffer = await generateVideo(audioBuffer, visualBuffer, { is_video });

    const key = `${S3_PREFIX}${fileName}.mp4`;

    await s3.send(new PutObjectCommand({
      Bucket: BUCKET_NAME,
      Key: key,
      Body: videoBuffer,
      ContentType: "video/mp4"
    }));

    return {
      statusCode: 200,
      body: { key }
    };

  } catch (err: unknown) {
    console.error(err);
    const message = err instanceof Error ? err.message : String(err);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: message })
    };
  }
};
