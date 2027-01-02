// Every address outside the guides that they may link to, with the dashboard page that serves it.
export const dashboard = "https://sendify.100xbuild.com";
export const destinations = new Map([
  ["/sign-in?redirect_url=%2Fonboarding", ["(auth)/sign-in/[[...sign-in]]", "(main)/onboarding"]],
  ["/dashboard/projects", ["(main)/dashboard/projects"]],
  ["/contact", ["contact"]],
].map(([path, pages]) => [`${dashboard}${path}`, pages.map((page) => `sendify-dashboard/app/${page}/page.tsx`)]));
