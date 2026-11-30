// QR poster maker — shared by barber.html and admin.html.
// Needs qrcode.min.js (loaded from cdnjs) on the page first.

// Makes a printable poster: shop name, QR code, and "scan" text.
// Pass barberName to make a barber's own poster ("BARBER: RAJU" under the shop name).
export function makePoster(link, shopName, barberName) {
  const holder = document.createElement("div");
  new window.QRCode(holder, {
    text: link, width: 600, height: 600,
    colorDark: "#000000", colorLight: "#ffffff",
    correctLevel: window.QRCode.CorrectLevel.M
  });
  const qr = holder.querySelector("canvas");

  const W = 800, H = 1100;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");

  g.fillStyle = "#090909"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#d4a24c"; g.fillRect(0, 0, W, 12); g.fillRect(0, H - 12, W, 12);

  g.textAlign = "center";
  g.fillStyle = "#f4f1ea";
  g.font = "900 64px system-ui, sans-serif";
  g.fillText(fit(g, shopName.toUpperCase(), W - 80, 64), W / 2, 120);
  g.fillStyle = "#d4a24c";
  g.font = "700 26px system-ui, sans-serif";
  if (barberName) {
    g.font = "800 34px system-ui, sans-serif";
    g.fillText(fit(g, "BARBER: " + barberName.toUpperCase(), W - 80, 34, "800"), W / 2, 170);
  } else {
    g.fillText("B A R B E R   S H O P", W / 2, 165);
  }

  g.fillStyle = "#ffffff";
  roundRect(g, 80, 210, 640, 640, 28); g.fill();
  g.drawImage(qr, 100, 230, 600, 600);

  g.fillStyle = "#f4f1ea";
  g.font = "800 46px system-ui, sans-serif";
  g.fillText("SCAN & COLLECT POINTS", W / 2, 935);
  g.fillStyle = "#d4a24c";
  g.font = "700 34px system-ui, sans-serif";
  g.fillText("5 VISITS = 1 FREE HAIRCUT", W / 2, 990);
  g.fillStyle = "#9a958c";
  g.font = "500 24px system-ui, sans-serif";
  g.fillText("Scan with your phone camera", W / 2, 1040);
  return c;
}

export function downloadPoster(canvas, name) {
  const a = document.createElement("a");
  a.download = name + "-qr-poster.png";
  a.href = canvas.toDataURL("image/png");
  document.body.appendChild(a); a.click(); a.remove();
}

function fit(g, text, maxW, size, weight = "900") {
  while (g.measureText(text).width > maxW && size > 22) {
    size -= 2; g.font = `${weight} ${size}px system-ui, sans-serif`;
  }
  return text;
}

// The customer link for a shop, or for one barber of that shop.
export function customerLink(shopId, barberUid, barberName) {
  const u = new URL("./", location.href);
  u.searchParams.set("shop", shopId);
  if (barberUid) { u.searchParams.set("b", barberUid); u.searchParams.set("n", barberName || ""); }
  return u.href;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
