"use strict";

// Minimal signed client for the Continuum operator link. Sentra's
// continuum.design ability uses this; it needs only the key file the owner
// provisions from Continuum's authority folder.

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const { sign, OPERATOR_PATH } = require("./sentra-operator");

class ContinuumOperatorClient {
  constructor(options = {}) {
    this.host = options.host || "127.0.0.1";
    this.port = Number(options.port || 4319);
    this.key = options.key || fs.readFileSync(options.keyFile);
    this.timeoutMs = Number(options.timeoutMs || 120000);
  }

  call(operation, input = {}) {
    const raw = JSON.stringify({ ...input, operation });
    const timestamp = String(Date.now());
    const nonce = crypto.randomBytes(18).toString("base64url");
    const signature = sign(this.key, "POST", OPERATOR_PATH, timestamp, nonce, raw);
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: this.host,
        port: this.port,
        path: OPERATOR_PATH,
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": Buffer.byteLength(raw),
          "X-Sentra-Operator-Timestamp": timestamp,
          "X-Sentra-Operator-Nonce": nonce,
          "X-Sentra-Operator-Signature": signature
        },
        timeout: this.timeoutMs
      }, res => {
        const chunks = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          let body = {};
          try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch (_) {}
          if (res.statusCode >= 200 && res.statusCode < 300 && body.ok !== false) return resolve(body);
          const error = new Error(body.error || `Continuum returned HTTP ${res.statusCode}.`);
          error.code = body.code || "CONTINUUM_OPERATOR_HTTP_" + res.statusCode;
          error.status = res.statusCode;
          error.details = body.details || null;
          reject(error);
        });
      });
      req.on("timeout", () => req.destroy(new Error("Continuum operator request timed out.")));
      req.on("error", reject);
      req.end(raw);
    });
  }
}

module.exports = { ContinuumOperatorClient };
