// Made-up settings shared by the app's server code and the sandbox. Browser code must not import this file.
export const projectId = "example-project";
export const sendKey = "example-send-key";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The sandbox's origin. The example sends only made-up data, so it refuses any other computer. */
export function sandboxOrigin(value = process.env.SENDIFY_SANDBOX_URL || "http://127.0.0.1:4010") {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== "http:" || !loopback.has(url.hostname) || url.href !== `${url.origin}/`) {
    throw new Error("Set SENDIFY_SANDBOX_URL to an http:// origin on this computer, such as http://127.0.0.1:4010.");
  }
  return url.origin;
}
