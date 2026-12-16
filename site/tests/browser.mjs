import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
const executablePath =
  process.env.CHROME_BIN ||
  [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    process.env.PROGRAMFILES &&
      process.env.PROGRAMFILES + "/Google/Chrome/Application/chrome.exe",
  ].find((path) => path && existsSync(path));
if (!executablePath)
  throw new Error("Set CHROME_BIN to a local Chrome or Chromium executable.");

export const launch = () => chromium.launch({ executablePath, headless: true });
