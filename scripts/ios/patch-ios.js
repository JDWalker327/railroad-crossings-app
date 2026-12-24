#!/usr/bin/env node
/* Patches the generated Capacitor iOS project:
   - app version + build number
   - iOS location permission strings
   - app icon (single-size 1024px, generated from icons/icon-512.png) */
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ROOT = path.resolve(__dirname, "..", "..");
const APP_DIR = path.join(ROOT, "ios", "App", "App");
const APP_VERSION = process.env.APP_VERSION || "1.0.0";
const BUILD_NUMBER = process.env.BUILD_NUMBER || "1";
const DISPLAY_NAME = "Railroad Crossings";
const LOCATION_TEXT = "Railroad Crossings uses your location to find railroad crossings near you.";

function setPlistString(plist, key, value) {
  const tag = `<key>${key}</key>`;
  const i = plist.indexOf(tag);
  if (i === -1) {
    const end = plist.lastIndexOf("</dict>");
    return plist.slice(0, end) + `\t${tag}\n\t<string>${value}</string>\n` + plist.slice(end);
  }
  const start = plist.indexOf("<string>", i) + "<string>".length;
  const end = plist.indexOf("</string>", i);
  return plist.slice(0, start) + value + plist.slice(end);
}

function setPlistBool(plist, key, value) {
  const tag = `<key>${key}</key>`;
  const i = plist.indexOf(tag);
  if (i === -1) {
    const end = plist.lastIndexOf("</dict>");
    return plist.slice(0, end) + `\t${tag}\n\t<${value}/>
` + plist.slice(end);
  }
  const nextTag = plist.indexOf("<", i + tag.length);
  const nextEnd = plist.indexOf(">", nextTag) + 1;
  return plist.slice(0, nextTag) + `<${value}/>` + plist.slice(nextEnd);
}

function setPlistArray(plist, key, values) {
  const tag = "<key>" + key + "</key>";
  const block = tag + "\n\t<array>\n" + values.map(function (v) { return "\t\t<string>" + v + "</string>"; }).join("\n") + "\n\t</array>\n";
  const i = plist.indexOf(tag);
  if (i === -1) {
    const end = plist.lastIndexOf("</dict>");
    return plist.slice(0, end) + "\t" + block + plist.slice(end);
  }
  const close = plist.indexOf("</array>", i + tag.length);
  return plist.slice(0, i) + block + plist.slice(close + "</array>".length + 1);
}

const ENTITLEMENTS = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
  '<plist version="1.0">',
  '<dict>',
  "\t<key>aps-environment</key>",
  "\t<string>production</string>",
  '</dict>',
  '</plist>',
  ""
].join("\n");

async function main() {
  const plistPath = path.join(APP_DIR, "Info.plist");
  let plist = fs.readFileSync(plistPath, "utf8");
  plist = setPlistString(plist, "CFBundleDisplayName", DISPLAY_NAME);
  plist = setPlistString(plist, "CFBundleShortVersionString", APP_VERSION);
  plist = setPlistString(plist, "CFBundleVersion", BUILD_NUMBER);
  plist = setPlistString(plist, "NSLocationWhenInUseUsageDescription", LOCATION_TEXT);
  plist = setPlistBool(plist, "ITSAppUsesNonExemptEncryption", false);
  plist = setPlistArray(plist, "UIBackgroundModes", ["remote-notification"]);
  fs.writeFileSync(plistPath, plist);

  // Push Notifications entitlement (APNs). fastlane points the target at it.
  fs.writeFileSync(path.join(APP_DIR, "App.entitlements"), ENTITLEMENTS);

  const appiconDir = path.join(APP_DIR, "Assets.xcassets", "AppIcon.appiconset");
  fs.mkdirSync(appiconDir, { recursive: true });
  fs.writeFileSync(
    path.join(appiconDir, "Contents.json"),
    JSON.stringify({
      images: [{ filename: "AppIcon-1024.png", idiom: "universal", platform: "ios", size: "1024x1024" }],
      info: { author: "xcode", version: 1 }
    }, null, 2)
  );
  await sharp(path.join(ROOT, "icons", "icon-512.png"))
    .resize(1024, 1024)
    .flatten({ background: "#000000" })
    .png()
    .toFile(path.join(appiconDir, "AppIcon-1024.png"));

  console.log(`iOS project patched: v${APP_VERSION} (${BUILD_NUMBER})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
