import { randomUUID } from "node:crypto";
import { HttpError } from "../http.js";
import { unseal } from "../security.js";

export const maxFileSize = 10 * 1024 * 1024;
export const driveScope = "https://www.googleapis.com/auth/drive.file";

export function requireDrive(config) {
  if (!config.GOOGLE_CLIENT_ID) throw new HttpError(503, "Google Drive is unavailable.");
  return Buffer.from(config.DRIVE_TOKEN_KEY, "base64");
}

async function googleFetch(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HttpError(502, "Google Drive could not be reached.");
  }
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 404) throw new HttpError(404, "Google Drive file not found.");
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new HttpError(409, "Google Drive authorization or file access failed. Reconnect your account and try again.");
    }
    throw new HttpError(502, "Google Drive request failed.");
  }
  return response;
}

async function googleJson(response) {
  try {
    return await response.json();
  } catch {
    throw new HttpError(502, "Google Drive returned an unexpected response.");
  }
}

export async function exchangeToken(config, fields) {
  requireDrive(config);
  const response = await googleFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      client_secret: config.GOOGLE_CLIENT_SECRET,
      ...fields
    })
  });
  const token = await googleJson(response);
  if (!token?.access_token) throw new HttpError(502, "Google did not return an access token.");
  return token;
}

const authorization = (token) => ({ Authorization: `Bearer ${token}` });

export async function driveAccountInfo(token) {
  const response = await googleFetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)", {
    headers: authorization(token)
  });
  const user = (await googleJson(response))?.user;
  if (!user?.emailAddress || !user.permissionId) throw new HttpError(502, "Google did not return account details.");
  return user;
}

async function driveAccess(pool, config, userId, permissionId) {
  const key = requireDrive(config);
  const { rows: [account] } = await pool.query(`
    SELECT permission_id, refresh_token_encrypted FROM drive_accounts
    WHERE user_id = $1 AND ($2::text IS NULL OR permission_id = $2)
  `, [userId, permissionId]);
  if (!account) throw new HttpError(409, "Connect the Google Drive account associated with this resource.");
  const { access_token: token } = await exchangeToken(config, {
    grant_type: "refresh_token",
    refresh_token: unseal(key, account.refresh_token_encrypted, `${userId}:${account.permission_id}`)
  });
  return { token, permissionId: account.permission_id };
}

export async function uploadToDrive(pool, config, userId, file) {
  const { token, permissionId } = await driveAccess(pool, config, userId);
  const boundary = randomUUID();
  const metadata = JSON.stringify({ name: file.name, mimeType: file.mime });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: ${file.mime}\r\n\r\n`),
    file.data,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  const response = await googleFetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST",
    headers: { ...authorization(token), "Content-Type": `multipart/related; boundary=${boundary}` },
    body
  });
  const id = (await googleJson(response))?.id;
  if (!id) throw new HttpError(502, "Google did not return a file ID.");
  return { id, permissionId, token };
}

export async function discardDriveUpload({ id, token }) {
  await googleFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authorization(token)
  });
}

export async function downloadFromDrive(pool, config, resource) {
  const { token } = await driveAccess(pool, config, resource.uploadedBy, resource.drive_permission_id);
  const response = await googleFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resource.drive_file_id)}?alt=media`, {
    headers: authorization(token)
  });

  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxFileSize) throw new HttpError(413, "Google Drive file exceeds the size limit.");
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, "Google Drive download was interrupted.");
  }
  return Buffer.concat(chunks, size);
}
