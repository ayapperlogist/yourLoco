let shops = [];
let me = JSON.parse(localStorage.getItem("me") || "{}");
let owner = null;
let shopLocation = null;

function byId(id) {
  return document.getElementById(id);
}

function safe(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function sendData(url, data) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  return { ok: response.ok, data: result };
}

function showMessage(text) {
  byId("toast").textContent = text;
  byId("toast").hidden = false;
  setTimeout(function () {
    byId("toast").hidden = true;
  }, 3500);
}

function getLocation() {
  return new Promise(function (resolve, reject) {
    if (!navigator.geolocation) {
      reject("This browser cannot share location");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      function (position) {
        resolve({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      function () {
        reject("Location permission was not given");
      }
    );
  });
}

function distanceInKm(a, b) {
  const toRadians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRadians;
  const dLng = (b.lng - a.lng) * toRadians;
  const x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(a.lat * toRadians) * Math.cos(b.lat * toRadians) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function readItems(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const parts = line.split("-");
    const price = Number(parts.pop());
    const name = parts.join("-").trim();
    if (name && !isNaN(price)) {
      items.push({ name: name, price: price, available: true });
    }
  }
  return items;
}

function lineWithoutPrice(text) {
  for (const line of text.split("\n")) {
    if (line.trim() && readItems(line).length === 0) {
      return line.trim();
    }
  }
  return "";
}

function mapLinkFor(location) {
  return "https://www.google.com/maps?q=" + location.lat + "," + location.lng;
}

function showMyDetails() {
  byId("me-name").value = me.name || "";
  byId("me-phone").value = me.phone || "";
  byId("me-consent").checked = me.consent === true;
  showMyLocation();
}

function showMyLocation() {
  if (me.location) {
    byId("me-location").textContent = "Location added. Showing shops near you.";
  } else {
    byId("me-location").textContent = "Location not added yet.";
  }
}

async function addMyLocation() {
  try {
    me.location = await getLocation();
    localStorage.setItem("me", JSON.stringify(me));
    showMyLocation();
    showShops();
  } catch (error) {
    byId("me-location").textContent = error;
  }
}

function saveMyDetails() {
  me.name = byId("me-name").value.trim();
  me.phone = byId("me-phone").value.trim();
  me.consent = byId("me-consent").checked;
  localStorage.setItem("me", JSON.stringify(me));
  byId("me-message").textContent = "Saved on this device.";
}

async function loadShops() {
  const response = await fetch("/api/shops");
  shops = await response.json();
  showShops();
}

function statusText(shop) {
  if (shop.freshness === "expired") {
    return "No recent confirmation";
  }
  let who = "a customer";
  if (shop.updatedBy === "owner") {
    who = "the seller";
  }
  let when = shop.minutesOld + " min ago";
  if (shop.minutesOld < 1) {
    when = "just now";
  }
  let text = "Confirmed " + when + " by " + who;
  if (shop.freshness === "old") {
    text += " - check again";
  }
  return text;
}

function badgeText(status) {
  if (status === "open") return "Reported open";
  if (status === "closed") return "Reported closed";
  return "Unknown";
}

function shopCard(shop) {
  let itemList = "";
  for (const item of shop.items) {
    if (item.available) {
      itemList += "<li class='in-stock'>" + safe(item.name) + " - Rs " + item.price + "</li>";
    } else {
      itemList += "<li class='out-of-stock'>" + safe(item.name) + " - Rs " + item.price + " (out of stock)</li>";
    }
  }

  let distance = "";
  if (shop.distance !== undefined) {
    distance = shop.distance.toFixed(1) + " km away";
  }

  let notice = "";
  if (shop.notice) {
    notice = "<p class='notice'>" + safe(shop.notice) + "</p>";
  }

  const mapLink = shop.mapLink || mapLinkFor(shop.location);

  return "<div class='card'>" +
    "<span class='badge " + shop.status + "'>" + badgeText(shop.status) + "</span>" +
    "<h3>" + safe(shop.name) + "</h3>" +
    "<p class='hint'>" + distance + "</p>" +
    "<p class='time " + shop.freshness + "'>" + statusText(shop) + "</p>" +
    notice +
    "<ul>" + itemList + "</ul>" +
    "<p><a href='tel:" + safe(shop.phone) + "'>Call shop</a> " +
    "<a href='" + safe(mapLink) + "' target='_blank'>Open in Google Maps</a></p>" +
    "<button onclick=\"sendMyDetails('" + shop.id + "')\">Send my details to this shop</button>" +
    "<p>Are you there now? " +
    "<button class='small' onclick=\"report('" + shop.id + "', 'open')\">It's open</button> " +
    "<button class='small' onclick=\"report('" + shop.id + "', 'closed')\">It's closed</button></p>" +
    "</div>";
}

function showShops() {
  const search = byId("search").value.trim().toLowerCase();
  const radius = Number(byId("radius").value);
  let list = [];

  for (const shop of shops) {
    let matches = shop.name.toLowerCase().includes(search);
    for (const item of shop.items) {
      if (item.name.toLowerCase().includes(search)) {
        matches = true;
      }
    }
    if (matches) {
      list.push(shop);
    }
  }

  if (me.location) {
    for (const shop of list) {
      shop.distance = distanceInKm(me.location, shop.location);
    }
    if (radius > 0) {
      list = list.filter(function (shop) {
        return shop.distance <= radius;
      });
    }
    list.sort(function (a, b) {
      return a.distance - b.distance;
    });
  }

  if (shops.length === 0) {
    byId("results").innerHTML = "<p>No shops have registered yet. Be the first one below!</p>";
  } else if (list.length === 0) {
    byId("results").innerHTML = "<p>No shops found. Try a bigger distance or another word.</p>";
  } else {
    byId("results").innerHTML = list.map(shopCard).join("");
  }
}

async function report(id, status) {
  await sendData("/api/shops/" + id + "/report", { status: status });
  showMessage("Thanks! Your report helps everyone nearby.");
  loadShops();
}

async function sendMyDetails(id) {
  if (!me.name || !me.phone) {
    showMessage("First fill in and save 'About you'.");
    return;
  }
  if (!me.consent) {
    showMessage("Tick the box to agree to share your details first.");
    return;
  }
  const data = { name: me.name, phone: me.phone };
  if (me.location) {
    data.lat = me.location.lat;
    data.lng = me.location.lng;
  }
  const result = await sendData("/api/shops/" + id + "/contact", data);
  if (result.ok) {
    showMessage("Sent! The seller can now call you.");
  } else {
    showMessage(result.data.error);
  }
}

async function logIn() {
  const pin = byId("login-pin").value;
  const result = await sendData("/api/login", { phone: byId("login-phone").value, pin: pin });
  if (!result.ok) {
    byId("owner-message").textContent = result.data.error;
    return;
  }
  owner = { shop: result.data, pin: pin };
  byId("owner-message").textContent = "";
  byId("login-form").hidden = true;
  byId("owner-form").hidden = false;
  showOwnerForm();
}

function logOut() {
  owner = null;
  byId("login-pin").value = "";
  byId("owner-message").textContent = "";
  byId("owner-form").hidden = true;
  byId("login-form").hidden = false;
}

function showOwnerForm() {
  const shop = owner.shop;
  byId("owner-title").textContent = shop.name;
  byId("owner-notice").value = shop.notice;
  if (shop.status === "closed") {
    byId("owner-status").value = "closed";
  } else {
    byId("owner-status").value = "open";
  }

  let rows = "";
  for (const item of shop.items) {
    let checked = "";
    if (item.available) {
      checked = "checked";
    }
    rows += "<div class='item-row'>" +
      "<input type='checkbox' " + checked + ">" +
      "<span>" + safe(item.name) + "</span>" +
      "<input type='number' min='0' value='" + item.price + "'>" +
      "</div>";
  }
  byId("owner-items").innerHTML = rows;

  let requests = "";
  for (const request of shop.requests) {
    let place = "No location shared";
    if (request.location) {
      place = "<a href='" + mapLinkFor(request.location) + "' target='_blank'>See location</a>";
    }
    requests += "<div class='request'><b>" + safe(request.name) + "</b> - " +
      "<a href='tel:" + safe(request.phone) + "'>" + safe(request.phone) + "</a> - " + place +
      " <span class='hint'>" + new Date(request.sentAt).toLocaleString() + "</span></div>";
  }
  if (requests === "") {
    requests = "<p class='hint'>Nobody has sent their details yet.</p>";
  }
  byId("owner-requests").innerHTML = requests;
  showCheckIn();
}

function showCheckIn() {
  if (!owner) {
    return;
  }
  const lastTime = owner.shop.checkedInAt;
  if (!lastTime) {
    byId("checkin-time").textContent = "You have not confirmed yet. Please confirm every hour.";
    byId("checkin-box").classList.add("due");
    return;
  }
  const minutes = Math.floor((Date.now() - lastTime) / 60000);
  if (minutes >= 60) {
    byId("checkin-time").textContent = "Last confirmed " + minutes + " min ago. Please confirm now!";
    byId("checkin-box").classList.add("due");
  } else {
    byId("checkin-time").textContent = "Last confirmed " + minutes + " min ago. Next check in " + (60 - minutes) + " min.";
    byId("checkin-box").classList.remove("due");
  }
}

async function checkIn(status) {
  const result = await sendData("/api/shops/" + owner.shop.id + "/checkin", {
    pin: owner.pin,
    status: status,
  });
  if (result.ok) {
    owner.shop = result.data;
    showOwnerForm();
    loadShops();
    showMessage("Thanks! Customers can see your shop is " + status + ".");
  } else {
    byId("owner-message").textContent = result.data.error;
  }
}

async function saveUpdate() {
  const items = [];
  for (const row of byId("owner-items").querySelectorAll(".item-row")) {
    items.push({
      name: row.querySelector("span").textContent,
      price: Number(row.querySelector("input[type=number]").value),
      available: row.querySelector("input[type=checkbox]").checked,
    });
  }
  const badLine = lineWithoutPrice(byId("owner-new-items").value);
  if (badLine) {
    byId("owner-message").textContent = "Add a price to \"" + badLine + "\", like: Milk 1 L - 90";
    return;
  }
  for (const item of readItems(byId("owner-new-items").value)) {
    items.push(item);
  }

  const result = await sendData("/api/shops/" + owner.shop.id + "/update", {
    pin: owner.pin,
    status: byId("owner-status").value,
    items: items,
    notice: byId("owner-notice").value.trim(),
  });

  if (result.ok) {
    byId("owner-message").textContent = "Saved! Customers can see your update now.";
    owner.shop = result.data;
    byId("owner-new-items").value = "";
    showOwnerForm();
    loadShops();
  } else {
    byId("owner-message").textContent = result.data.error;
  }
}

async function addShopLocation() {
  try {
    shopLocation = await getLocation();
    byId("reg-location").textContent = "Shop location added.";
  } catch (error) {
    byId("reg-location").textContent = error;
  }
}

function readPhoto() {
  return new Promise(function (resolve, reject) {
    const file = byId("reg-bill").files[0];
    if (!file) {
      resolve(null);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      reject("Please choose a photo under 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      resolve(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

async function register() {
  const badLine = lineWithoutPrice(byId("reg-items").value);
  if (badLine) {
    byId("reg-message").textContent = "Add a price to \"" + badLine + "\", like: Rice 5 kg - 650";
    return;
  }

  let photo = null;
  try {
    photo = await readPhoto();
  } catch (error) {
    byId("reg-message").textContent = error;
    return;
  }

  const data = {
    name: byId("reg-name").value.trim(),
    pan: byId("reg-pan").value.trim(),
    billPhoto: photo,
    mapLink: byId("reg-map").value.trim(),
    items: readItems(byId("reg-items").value),
    phone: byId("reg-phone").value.trim(),
    pin: byId("reg-pin").value,
  };
  if (shopLocation) {
    data.lat = shopLocation.lat;
    data.lng = shopLocation.lng;
  }

  const result = await sendData("/api/shops", data);
  if (result.ok) {
    byId("reg-message").textContent = "Registered! Log in above with your phone and PIN to set your status.";
    loadShops();
  } else {
    byId("reg-message").textContent = result.data.error;
  }
}

byId("me-locate").addEventListener("click", addMyLocation);
byId("me-save").addEventListener("click", saveMyDetails);
byId("search").addEventListener("input", showShops);
byId("radius").addEventListener("change", showShops);
byId("login-button").addEventListener("click", logIn);
byId("logout-button").addEventListener("click", logOut);
byId("owner-save").addEventListener("click", saveUpdate);
byId("checkin-open").addEventListener("click", function () {
  checkIn("open");
});
byId("checkin-closed").addEventListener("click", function () {
  checkIn("closed");
});
byId("reg-locate").addEventListener("click", addShopLocation);
byId("reg-save").addEventListener("click", register);

showMyDetails();
loadShops();
setInterval(loadShops, 60000);
setInterval(showCheckIn, 60000);
