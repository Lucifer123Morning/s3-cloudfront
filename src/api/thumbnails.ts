import { getBearerToken, validateJWT } from "../auth";
import { respondWithJSON } from "./json";
import { getVideo, updateVideo } from "../db/videos";
import { getInMemoryURL } from "./assets";
import type { ApiConfig } from "../config";
import type { BunRequest } from "bun";
import { BadRequestError, NotFoundError, UserForbiddenError } from "./errors";
import * as path from "node:path";
import { randomBytes } from "node:crypto";

type Thumbnail = {
  data: ArrayBuffer;
  mediaType: string;
};

const videoThumbnails: Map<string, Thumbnail> = new Map();

export async function handlerGetThumbnail(cfg: ApiConfig, req: BunRequest) {
  const { videoId } = req.params as { videoId?: string };
  if (!videoId) {
    throw new BadRequestError("Invalid video ID");
  }

  const video = getVideo(cfg.db, videoId);
  if (!video) {
    throw new NotFoundError("Couldn't find video");
  }

  const thumbnail = videoThumbnails.get(videoId);
  if (!thumbnail) {
    throw new NotFoundError("Thumbnail not found");
  }

  return new Response(thumbnail.data, {
    headers: {
      "Content-Type": thumbnail.mediaType,
      "Cache-Control": "no-store",
    },
  });
}

export async function handlerUploadThumbnail(cfg: ApiConfig, req: BunRequest) {
  const { videoId } = req.params as { videoId?: string };
  if (!videoId) throw new BadRequestError("Invalid video ID");

  const token = getBearerToken(req.headers);
  const userID = validateJWT(token, cfg.jwtSecret);

  const video = getVideo(cfg.db, videoId);
  if (!video) throw new NotFoundError("Couldn't find video");
  if (video.userID !== userID) throw new UserForbiddenError("Not authorized to update this video");

  const formData = await req.formData();
  const file = formData.get("thumbnail");
  if (!(file instanceof File)) throw new BadRequestError("Thumbnail file missing");

  // Проверяем тип
  if (!["image/jpeg", "image/png"].includes(file.type)) {
    throw new BadRequestError("Unsupported thumbnail media type");
  }

  // Проверяем размер
  const MAX_UPLOAD_SIZE = 10 << 20;
  if (file.size > MAX_UPLOAD_SIZE) {
    throw new BadRequestError("Thumbnail file exceeds 10MB");
  }

  // Читаем данные
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  // Генерируем случайное имя файла
  const randomName = randomBytes(32).toString("base64url");
  const extension = file.type === "image/jpeg" ? "jpg" : "png";
  const fileName = `${randomName}.${extension}`;

  // Полный путь к файлу
  const filePath = path.join(cfg.assetsRoot, fileName);

  // Сохраняем на диск
  await Bun.write(filePath, buffer);

  // Формируем новый URL
  const thumbnailUrl = `http://localhost:${cfg.port}/assets/${fileName}`;

  // Обновляем видео
  video.thumbnailURL = thumbnailUrl;
  updateVideo(cfg.db, video);

  return respondWithJSON(200, video);
}