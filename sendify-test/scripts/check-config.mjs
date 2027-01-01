// Checks that the demo's Clerk and Convex settings are present and belong together.
// Messages name settings and never print their values.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const required = [
  "NEXT_PUBLIC_CONVEX_URL",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
  "CLERK_JWT_ISSUER_DOMAIN",
];

function readOrigin(value) {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url && url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password ? url : null;
}

// A Clerk publishable key encodes the instance's frontend API host, which is also its issuer.
function issuerFromPublishableKey(key) {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(key)?.[1];
  const host = encoded && Buffer.from(encoded, "base64").toString("utf8");
  return host && /^[a-z0-9.-]+\$$/i.test(host) ? `https://${host.slice(0, -1).toLowerCase()}` : null;
}

export function checkConfig(env) {
  const value = (name) => env[name]?.trim() ?? "";
  const problems = required.filter((name) => !value(name)).map((name) => `${name} is not set.`);

  const convexUrl = value("NEXT_PUBLIC_CONVEX_URL");
  if (convexUrl && !/^https?:$/.test(readOrigin(convexUrl)?.protocol ?? "")) {
    problems.push("NEXT_PUBLIC_CONVEX_URL must be the HTTP(S) origin of the demo Convex deployment.");
  }

  const publishableKey = value("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
  const secretKey = value("CLERK_SECRET_KEY");
  const keyIssuer = publishableKey && issuerFromPublishableKey(publishableKey);
  if (publishableKey && !keyIssuer) {
    problems.push("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is not a Clerk publishable key.");
  }
  if (secretKey && !/^sk_(?:test|live)_/.test(secretKey)) {
    problems.push("CLERK_SECRET_KEY is not a Clerk secret key.");
  } else if (secretKey && keyIssuer && secretKey.slice(3, 7) !== publishableKey.slice(3, 7)) {
    problems.push("CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY mix test and live Clerk keys.");
  }

  const issuer = value("CLERK_JWT_ISSUER_DOMAIN");
  if (issuer) {
    const url = readOrigin(issuer);
    if (url?.protocol !== "https:") {
      problems.push("CLERK_JWT_ISSUER_DOMAIN must be the HTTPS issuer of the Clerk `convex` JWT template.");
    } else if (keyIssuer && url.origin !== keyIssuer) {
      problems.push(
        "CLERK_JWT_ISSUER_DOMAIN and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY belong to different Clerk instances. " +
        "Sign-in would succeed and then Convex would reject the session. Copy the issuer from this instance's `convex` JWT template.",
      );
    }
  }

  if (Boolean(value("DEMO_FEED_SAMPLE_RECIPIENT_ID")) && !value("DEMO_FEED_PROJECT_ID")) {
    problems.push("DEMO_FEED_SAMPLE_RECIPIENT_ID needs DEMO_FEED_PROJECT_ID.");
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  const env = { ...process.env };
  const problems = [];
  if (process.argv.includes("--deployment")) {
    // Read what the configured Convex deployment uses instead of the local copy.
    try {
      env.CLERK_JWT_ISSUER_DOMAIN = execFileSync("npx", ["convex", "env", "get", "CLERK_JWT_ISSUER_DOMAIN"], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      problems.push("Could not read CLERK_JWT_ISSUER_DOMAIN from the Convex deployment. Run `npx convex dev` once to link it.");
    }
  }
  problems.push(...checkConfig(env));
  if (problems.length > 0) {
    console.error(["The demo is not configured:", ...problems.map((problem) => `- ${problem}`)].join("\n"));
    process.exit(1);
  }
  console.log("The demo's Clerk and Convex settings are present and match.");
}
