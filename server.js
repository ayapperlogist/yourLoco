const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, "data.json");
const FRONTEND_DIR = path.join(__dirname, "frontend");
const UPLOAD_DIR = path.join(__dirname, "uploads");
const MAX_SIZE = 3 * 1024 * 1024;

function loadShops() {
  if (!fs.existsSync(DATA_FILE)) {
    return [];
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

function saveShops(shops) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(shops, null, 2));
}

function cleanText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function cleanPhone(value) {
  return String(value || "").replace(/[ -]/g, "");
}

function isValidPhone(value) {
  return /^[0-9]{10}$/.test(cleanPhone(value));
}

function isValidPan(value) {
  return /^[0-9]{9}$/.test(String(value || "").trim());
}

function makeLocation(lat, lng) {
  lat = Number(lat);
  lng = Number(lng);
  if (isNaN(lat) || isNaN(lng) || !lat || !lng) {
    return null;
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  return { lat: lat, lng: lng };
}

function isShortMapsLink(link) {
  return link.startsWith("https://maps.app.goo.gl/") ||
    link.startsWith("https://goo.gl/maps/");
}

function isGoogleMapsLink(link) {
  return isShortMapsLink(link) ||
    link.startsWith("https://www.google.com/maps") ||
    link.startsWith("https://maps.google.com/");
}

function findCoordinates(link) {
  let text = link;
  try {
    text = decodeURIComponent(link);
  } catch (error) {
    text = link;
  }
  const patterns = [
    /@(-?\d+\.\d+),(-?\d+\.\d+)/,
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /[?&](?:q|ll|query)=(-?\d+\.\d+),\s*\+?(-?\d+\.\d+)/,
    /\/search\/(-?\d+\.\d+),\s*\+?(-?\d+\.\d+)/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      return makeLocation(match[1], match[2]);
    }
  }
  return null;
}

async function locationFromLink(link) {
  let url = link;
  for (let step = 0; step < 3; step++) {
    const location = findCoordinates(url);
    if (location) {
      return location;
    }
    if (!isShortMapsLink(url)) {
      return null;
    }
    try {
      const response = await fetch(url, { redirect: "manual" });
      url = response.headers.get("location") || "";
    } catch (error) {
      return null;
    }
  }
  return null;
}

function cleanItems(items) {
  if (!Array.isArray(items)) {
    return [];
  }
  const result = [];
  for (const item of items.slice(0, 50)) {
    const name = cleanText(item.name, 40);
    if (name) {
      result.push({
        name: name,
        price: Math.max(0, Math.round(Number(item.price) || 0)),
        available: item.available !== false,
      });
    }
  }
  return result;
}

function saveBillPhoto(photo, shopId) {
  const match = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(photo || "");
  if (!match) {
    return null;
  }
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR);
  }
  const fileName = shopId + "." + match[1];
  fs.writeFileSync(path.join(UPLOAD_DIR, fileName), Buffer.from(match[2], "base64"));
  return fileName;
}

function publicShop(shop) {
  let minutesOld = Infinity;
  if (shop.updatedAt) {
    minutesOld = (Date.now() - shop.updatedAt) / 60000;
  }

  let status = shop.status;
  let freshness = "fresh";
  if (minutesOld >= 60) {
    status = "unknown";
    freshness = "expired";
  } else if (minutesOld >= 30) {
    freshness = "old";
  }

  return {
    id: shop.id,
    name: shop.name,
    mapLink: shop.mapLink,
    location: shop.location,
    phone: shop.phone,
    items: shop.items,
    notice: shop.notice,
    updatedBy: shop.updatedBy,
    status: status,
    freshness: freshness,
    minutesOld: Math.floor(minutesOld),
  };
}

function ownerShop(shop) {
  const result = publicShop(shop);
  result.pan = shop.pan;
  result.requests = shop.requests;
  result.checkedInAt = shop.checkedInAt || null;
  return result;
}

function sendJson(res, code, data) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise(function (resolve) {
    let body = "";
    let tooBig = false;
    req.on("data", function (chunk) {
      if (body.length + chunk.length > MAX_SIZE) {
        tooBig = true;
      } else {
        body += chunk;
      }
    });
    req.on("end", function () {
      if (tooBig) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (error) {
        resolve({});
      }
    });
  });
}

function checkNewShop(data, shops, location) {
  if (!cleanText(data.name, 60)) return "Please enter your shop name";
  if (!isValidPan(data.pan)) return "PAN/VAT number must be 9 digits";
  if (!location) return "We could not find your shop's location. Paste the Google Maps link again, or press 'Or use my current location' inside your shop.";
  if (!isValidPhone(data.phone)) return "Phone number must be 10 digits";
  if (String(data.pin || "").length < 4) return "PIN must be at least 4 digits";
  for (const shop of shops) {
    if (shop.phone === cleanPhone(data.phone)) return "This phone number is already registered";
  }
  return "";
}

async function registerShop(res, data, shops) {
  let mapLink = cleanText(data.mapLink, 300);
  if (!isGoogleMapsLink(mapLink)) {
    mapLink = "";
  }
  let location = makeLocation(data.lat, data.lng);
  if (!location && mapLink) {
    location = await locationFromLink(mapLink);
  }

  const problem = checkNewShop(data, shops, location);
  if (problem) {
    return sendJson(res, 400, { error: problem });
  }

  const id = String(Date.now());
  const shop = {
    id: id,
    name: cleanText(data.name, 60),
    pan: String(data.pan).trim(),
    billFile: saveBillPhoto(data.billPhoto, id),
    mapLink: mapLink,
    location: location,
    phone: cleanPhone(data.phone),
    pin: String(data.pin),
    items: cleanItems(data.items),
    status: "unknown",
    notice: "",
    updatedAt: null,
    updatedBy: null,
    requests: [],
  };
  shops.push(shop);
  saveShops(shops);
  sendJson(res, 201, publicShop(shop));
}

function loginOwner(res, data, shops) {
  const shop = shops.find(function (s) {
    return s.phone === cleanPhone(data.phone) && s.pin === String(data.pin);
  });
  if (!shop) {
    return sendJson(res, 403, { error: "Phone number or PIN is wrong" });
  }
  sendJson(res, 200, ownerShop(shop));
}

function reportStatus(res, data, shops, shop) {
  if (data.status !== "open" && data.status !== "closed") {
    return sendJson(res, 400, { error: "Status must be open or closed" });
  }
  shop.status = data.status;
  shop.updatedAt = Date.now();
  shop.updatedBy = "customer";
  saveShops(shops);
  sendJson(res, 200, publicShop(shop));
}

function contactShop(res, data, shops, shop) {
  const name = cleanText(data.name, 60);
  if (!name || !isValidPhone(data.phone)) {
    return sendJson(res, 400, { error: "Please save your name and 10 digit phone number first" });
  }
  shop.requests.unshift({
    name: name,
    phone: cleanPhone(data.phone),
    location: makeLocation(data.lat, data.lng),
    sentAt: Date.now(),
  });
  shop.requests = shop.requests.slice(0, 100);
  saveShops(shops);
  sendJson(res, 200, { ok: true });
}

function updateShop(res, data, shops, shop) {
  if (String(data.pin) !== shop.pin) {
    return sendJson(res, 403, { error: "Wrong PIN" });
  }
  if (data.status === "open" || data.status === "closed") {
    shop.status = data.status;
  }
  shop.items = cleanItems(data.items);
  shop.notice = cleanText(data.notice, 140);
  shop.updatedAt = Date.now();
  shop.updatedBy = "owner";
  shop.checkedInAt = Date.now();
  saveShops(shops);
  sendJson(res, 200, ownerShop(shop));
}

function checkIn(res, data, shops, shop) {
  if (String(data.pin) !== shop.pin) {
    return sendJson(res, 403, { error: "Wrong PIN" });
  }
  if (data.status !== "open" && data.status !== "closed") {
    return sendJson(res, 400, { error: "Status must be open or closed" });
  }
  shop.status = data.status;
  shop.updatedAt = Date.now();
  shop.updatedBy = "owner";
  shop.checkedInAt = Date.now();
  saveShops(shops);
  sendJson(res, 200, ownerShop(shop));
}

async function handleApi(req, res) {
  const shops = loadShops();
  const parts = req.url.split("/");
  let data = {};
  if (req.method === "POST") {
    data = await readBody(req);
  }
  if (data === null) {
    return sendJson(res, 413, { error: "That is too big. Use a photo under 2 MB." });
  }

  if (req.method === "GET" && req.url === "/api/shops") {
    return sendJson(res, 200, shops.map(publicShop));
  }
  if (req.method === "POST" && req.url === "/api/shops") {
    return registerShop(res, data, shops);
  }
  if (req.method === "POST" && req.url === "/api/login") {
    return loginOwner(res, data, shops);
  }

  const shop = shops.find(function (s) {
    return s.id === parts[3];
  });
  if (!shop || req.method !== "POST") {
    return sendJson(res, 404, { error: "Not found" });
  }

  if (parts[4] === "report") return reportStatus(res, data, shops, shop);
  if (parts[4] === "contact") return contactShop(res, data, shops, shop);
  if (parts[4] === "update") return updateShop(res, data, shops, shop);
  if (parts[4] === "checkin") return checkIn(res, data, shops, shop);
  sendJson(res, 404, { error: "Not found" });
}

const FILE_TYPES = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
};

function serveFile(req, res) {
  let fileName = req.url.split("?")[0];
  if (fileName === "/") {
    fileName = "/index.html";
  }
  const filePath = path.join(FRONTEND_DIR, fileName);

  if (!filePath.startsWith(FRONTEND_DIR + path.sep)) {
    res.writeHead(403);
    return res.end("Not allowed");
  }

  fs.readFile(filePath, function (error, content) {
    if (error) {
      res.writeHead(404);
      return res.end("Page not found");
    }
    const type = FILE_TYPES[path.extname(filePath)] || "text/plain";
    res.writeHead(200, { "Content-Type": type });
    res.end(content);
  });
}

const server = http.createServer(function (req, res) {
  if (req.url.startsWith("/api/")) {
    handleApi(req, res).catch(function (error) {
      console.log(error);
      sendJson(res, 500, { error: "Something went wrong" });
    });
  } else {
    serveFile(req, res);
  }
});

function remindSellers() {
  const oneHour = 60 * 60 * 1000;
  const late = loadShops().filter(function (shop) {
    return !shop.checkedInAt || Date.now() - shop.checkedInAt >= oneHour;
  });
  if (late.length > 0) {
    console.log("Shops that have not confirmed in the last hour:");
    for (const shop of late) {
      console.log("- " + shop.name + " (" + shop.phone + ")");
    }
  }
}

server.listen(PORT, function () {
  console.log("yourLoco is running at http://localhost:" + PORT);
});

setInterval(remindSellers, 60 * 60 * 1000);
