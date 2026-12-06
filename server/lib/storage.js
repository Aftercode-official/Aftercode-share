import { GridFSBucket } from "mongodb";
import { Readable } from "node:stream";
import { getDb } from "../db.js";
import { config } from "../config.js";

function bucket(name) {
  return new GridFSBucket(getDb(), { bucketName: name });
}

export function publicUrl(bucketName, path) {
  if (!path) return "";
  return `${config.publicBaseUrl}/files/${bucketName}/${encodeURI(path)}`;
}

export function isUserStoragePath(path, userId) {
  return typeof path === "string"
    && path.startsWith(`${userId}/`)
    && !path.includes("..")
    && !path.includes("\\");
}

export async function uploadFile(bucketName, path, buffer, contentType) {
  const grid = bucket(bucketName);
  const uploadStream = grid.openUploadStream(path, {
    contentType: contentType || "application/octet-stream"
  });
  await new Promise((resolve, reject) => {
    Readable.from(buffer)
      .on("error", reject)
      .pipe(uploadStream)
      .on("error", reject)
      .on("finish", resolve);
  });
  return path;
}

export async function removeFiles(bucketName, paths) {
  if (!paths?.length) return;
  const grid = bucket(bucketName);
  const files = await getDb()
    .collection(`${bucketName}.files`)
    .find({ filename: { $in: paths } })
    .toArray();
  for (const file of files) {
    try {
      await grid.delete(file._id);
    } catch (error) {
      console.error(`[storage] unable to delete ${file.filename}`, error);
    }
  }
}

export function openDownloadStream(bucketName, path) {
  const grid = bucket(bucketName);
  return grid.openDownloadStreamByName(path);
}

export async function statFile(bucketName, path) {
  return getDb().collection(`${bucketName}.files`).findOne({ filename: path });
}