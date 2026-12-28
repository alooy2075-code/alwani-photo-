// ALWANI PHOTO — موقع مستقل لبيع صور المباريات
// Node.js فقط بدون أي مكتبات خارجية. التشغيل: node server.js
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { paymentConfig, createPaymentSession } = require("./payment");

// تحميل .env بسيط (بدون مكتبات)
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
} catch {}

const PORT = process.env.PORT || 3000;
const OWNER_PASSWORD = process.env.OWNER_PASSWORD || "change-me";
// DATA_DIR: ضعه على قرص دائم عند الاستضافة (مثال Railway Volume على /data)
// حتى لا تضيع الصور والطلبات عند إعادة تشغيل الخادم.
const DATA_DIR = process.env.DATA_DIR || __dirname;
const DB_PATH = path.join(DATA_DIR, "data", "db.json");
const ORIGINALS = path.join(DATA_DIR, "uploads", "originals");
const PREVIEWS = path.join(DATA_DIR, "uploads", "previews");
const GRADED = path.join(DATA_DIR, "uploads", "graded");
const PROOFS = path.join(DATA_DIR, "uploads", "proofs");
for (const d of [ORIGINALS, PREVIEWS, GRADED, PROOFS]) fs.mkdirSync(d, { recursive: true });
// عند أول تشغيل على قرص دائم فارغ: انسخ الصور المزروعة من المشروع
for (const [srcDir, dstDir] of [[path.join(__dirname,"uploads","originals"),ORIGINALS],[path.join(__dirname,"uploads","previews"),PREVIEWS]]) {
  try { for (const f of fs.readdirSync(srcDir)) { const dst=path.join(dstDir,f); if(!fs.existsSync(dst)) fs.copyFileSync(path.join(srcDir,f),dst); } } catch {}
}
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

// ---------- قاعدة البيانات (ملف JSON) ----------
const seedPhotos = [
  { n: [], c: ["أزرق", "أبيض"], d: "لاعبان يتنافسان على الكرة، الأبيض يرتقي لضربها برأسه" },
  { n: [77], c: ["أزرق داكن", "أحمر"], d: "حكم بقميص أحمر بجانب لاعب أزرق داكن رقم 77" },
  { n: [29, 10], c: ["أزرق", "أبيض"], d: "لاعب أزرق رقم 29 يحتفل رافعًا ذراعه وبجانبه أبيض رقم 10" },
  { n: [4], c: ["أزرق", "أسود"], d: "مدرب على خط الملعب وخلفه لاعب أزرق رقم 4" },
  { n: [24, 10, 4], c: ["أبيض", "أزرق"], d: "أبيض رقم 24 ورقم 10 بجوار منافس أزرق رقم 4" },
  { n: [], c: ["أبيض", "أحمر", "أخضر"], d: "لاعب أبيض يركض نحو الكرة وحارس أخضر قرب المرمى" },
  { n: [88], c: ["أبيض", "أحمر"], d: "لاعب أبيض رقم 88 يسيطر على الكرة" },
  { n: [20], c: ["أبيض", "أزرق"], d: "لاعب أبيض رقم 20 يستعد للتسديد" },
  { n: [4], c: ["أزرق", "أبيض"], d: "لاعب أزرق رقم 4 يتحرك نحو الكرة قرب راية الركنية" },
];
function seedDb() {
  const now = new Date().toISOString();
  return {
    settings: { priceFils: 80, gradeExtraFils: 40, minOrderPhotos: 10 },
    albums: [{ id: 1, title: "الرفاع الشرقي × النجمة", homeTeam: "الرفاع الشرقي", awayTeam: "النجمة", matchDate: null, venue: null, published: true, createdAt: now }],
    photos: seedPhotos.map((p, i) => ({
      id: i + 1, albumId: 1, file: `seed-${i + 1}.jpg`, numbers: p.n, colors: p.c,
      description: p.d, published: true, createdAt: now,
    })),
    players: [], orders: [], notifications: [], sessions: {},
    nextId: { album: 2, photo: 10, player: 1, order: 1, notification: 1 },
  };
}
let db;
try { db = JSON.parse(fs.readFileSync(DB_PATH, "utf8")); }
catch { db = seedDb(); saveDb(); }
function saveDb() { fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2)); }
// ترحيل إعدادات النسخ القديمة: 75 فلسًا أصبحت 80، وإضافة فرق تعديل الألوان
if (db.settings.priceFils === 75) db.settings.priceFils = 80;
if (db.settings.gradeExtraFils == null) db.settings.gradeExtraFils = 40;
saveDb();

// ---------- أدوات ----------
const hashPw = (pw, salt = crypto.randomBytes(16).toString("hex")) =>
  salt + ":" + crypto.scryptSync(pw, salt, 32).toString("hex");
const checkPw = (pw, stored) => {
  const [salt] = stored.split(":");
  return crypto.timingSafeEqual(Buffer.from(hashPw(pw, salt)), Buffer.from(stored));
};
function sessionUser(req) {
  const cookie = req.headers.cookie || "";
  const token = (cookie.match(/session=([a-f0-9]+)/) || [])[1];
  const s = token && db.sessions[token];
  if (!s) return null;
  if (s.role === "owner") return { role: "owner" };
  const p = db.players.find((x) => x.id === s.playerId);
  return p ? { role: "player", player: p } : null;
}
function newSession(res, data) {
  const token = crypto.randomBytes(24).toString("hex");
  db.sessions[token] = data; saveDb();
  res.setHeader("Set-Cookie", `session=${token}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`);
}
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > 25 * 1024 * 1024) reject(new Error("too large")); chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); } catch { resolve({}); } });
    req.on("error", reject);
  });
}
const publicPhoto = (p) => ({
  id: p.id, albumId: p.albumId, numbers: p.numbers, colors: p.colors,
  description: p.description, previewUrl: `/previews/${p.file}`,
  priceFils: db.settings.priceFils,
  gradedPriceFils: db.settings.priceFils + db.settings.gradeExtraFils,
});
function notifyAll(title, body, albumId) {
  for (const pl of db.players) {
    db.notifications.push({ id: db.nextId.notification++, playerId: pl.id, title, body, albumId, read: false, createdAt: new Date().toISOString() });
  }
}
function makePreview(originalPath, previewPath) {
  return new Promise((resolve) => {
    execFile("python3", [path.join(__dirname, "watermark.py"), originalPath, previewPath],
      { timeout: 30000 }, (err) => {
        if (err) { try { fs.copyFileSync(originalPath, previewPath); } catch {} }
        resolve(!err);
      });
  });
}

function makeGraded(originalPath, gradedPath) {
  return new Promise((resolve) => {
    if (fs.existsSync(gradedPath)) return resolve(true);
    execFile("python3", [path.join(__dirname, "grade.py"), originalPath, gradedPath],
      { timeout: 60000 }, (err) => resolve(!err && fs.existsSync(gradedPath)));
  });
}

// ---------- واجهة API ----------
async function api(req, res, url) {
  const user = sessionUser(req);
  const ownerOnly = () => { if (!user || user.role !== "owner") { sendJson(res, 403, { error: "للمالك فقط" }); return false; } return true; };
  const playerOnly = () => { if (!user || user.role !== "player") { sendJson(res, 401, { error: "سجّل دخولك أولًا" }); return false; } return true; };
  const body = req.method === "POST" ? await readBody(req) : {};
  const p = url.pathname;

  if (p === "/api/bootstrap") {
    const albums = db.albums.filter((a) => a.published || (user && user.role === "owner"))
      .map((a) => ({ ...a, photoCount: db.photos.filter((x) => x.albumId === a.id && x.published).length }));
    const photos = db.photos.filter((x) => x.published).map(publicPhoto);
    let me = null, favorites = [], purchased = [], purchasedGraded = [], myOrders = [], notifications = [];
    if (user && user.role === "player") {
      const pl = user.player;
      me = { id: pl.id, name: pl.name, phone: pl.phone, team: pl.team, jersey: pl.jersey };
      favorites = pl.favorites || [];
      myOrders = db.orders.filter((o) => o.playerId === pl.id);
      purchased = myOrders.filter((o) => o.status === "confirmed").flatMap((o) => o.photoIds);
      purchasedGraded = myOrders.filter((o) => o.status === "confirmed")
        .flatMap((o) => (o.items || []).filter((i) => i.grade).map((i) => i.photoId));
      notifications = db.notifications.filter((n) => n.playerId === pl.id).slice(-30).reverse();
    }
    return sendJson(res, 200, {
      albums, photos, settings: db.settings, payment: paymentConfig(),
      isOwner: Boolean(user && user.role === "owner"), me, favorites, purchased, purchasedGraded, myOrders, notifications,
    });
  }

  if (p === "/api/search") {
    const q = (url.searchParams.get("q") || "").trim();
    const albumId = Number(url.searchParams.get("albumId")) || null;
    let list = db.photos.filter((x) => x.published && (!albumId || x.albumId === albumId));
    if (/^\d+$/.test(q)) {
      const num = Number(q);
      list = list.filter((x) => x.numbers.includes(num));
    } else if (q) {
      const words = q.split(/\s+/).filter(Boolean);
      list = list.map((x) => {
        const hay = `${x.description} ${x.colors.join(" ")} ${x.numbers.join(" ")}`;
        const score = words.reduce((s, w) => s + (hay.includes(w) ? 1 : 0), 0);
        return { x, score };
      }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).map((r) => r.x);
    }
    return sendJson(res, 200, { photos: list.map(publicPhoto) });
  }

  // ----- حساب اللاعب -----
  // دخول اللاعب: الاسم + رقم القميص + رقم الهاتف فقط — بدون بريد وبدون كلمة مرور.
  // نفس رقم الهاتف = نفس الحساب، فتبقى طلباته ومشترياته ومحفوظته كما هي.
  if (p === "/api/player-enter") {
    const name = String(body.name || "").trim();
    const phone = String(body.phone || "").replace(/[\s-]/g, "");
    const jersey = body.jersey != null && body.jersey !== "" ? Number(body.jersey) : null;
    if (!name || !phone || jersey == null || isNaN(jersey))
      return sendJson(res, 400, { error: "اكتب اسمك ورقم قميصك ورقم هاتفك" });
    let pl = db.players.find((x) => String(x.phone).replace(/[\s-]/g, "") === phone);
    if (!pl) {
      pl = { id: db.nextId.player++, name, phone, passwordHash: hashPw(crypto.randomBytes(16).toString("hex")), team: body.team || "", jersey, favorites: [], createdAt: new Date().toISOString() };
      db.players.push(pl);
    } else { pl.name = name; pl.jersey = jersey; }
    newSession(res, { role: "player", playerId: pl.id }); saveDb();
    return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/register") {
    const { name, phone, password, team, jersey } = body;
    if (!name || !phone || !password) return sendJson(res, 400, { error: "الاسم ورقم الهاتف وكلمة المرور مطلوبة" });
    if (db.players.some((x) => x.phone === phone)) return sendJson(res, 400, { error: "هذا الرقم مسجل، سجّل دخولك" });
    const pl = { id: db.nextId.player++, name, phone, passwordHash: hashPw(password), team: team || "", jersey: jersey || null, favorites: [], createdAt: new Date().toISOString() };
    db.players.push(pl); newSession(res, { role: "player", playerId: pl.id }); saveDb();
    return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/login") {
    const pl = db.players.find((x) => x.phone === body.phone);
    if (!pl || !checkPw(body.password || "", pl.passwordHash)) return sendJson(res, 401, { error: "رقم الهاتف أو كلمة المرور غير صحيحة" });
    newSession(res, { role: "player", playerId: pl.id });
    return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/owner-login") {
    if (body.password !== OWNER_PASSWORD) return sendJson(res, 401, { error: "كلمة مرور المالك غير صحيحة" });
    newSession(res, { role: "owner" });
    return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/logout") {
    const token = ((req.headers.cookie || "").match(/session=([a-f0-9]+)/) || [])[1];
    if (token) delete db.sessions[token];
    saveDb();
    res.setHeader("Set-Cookie", "session=; HttpOnly; Path=/; Max-Age=0");
    return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/favorite") {
    if (!playerOnly()) return;
    const pl = user.player; pl.favorites = pl.favorites || [];
    const i = pl.favorites.indexOf(body.photoId);
    if (i >= 0) pl.favorites.splice(i, 1); else pl.favorites.push(body.photoId);
    saveDb(); return sendJson(res, 200, { favorites: pl.favorites });
  }
  if (p === "/api/notifications-read") {
    if (!playerOnly()) return;
    db.notifications.forEach((n) => { if (n.playerId === user.player.id) n.read = true; });
    saveDb(); return sendJson(res, 200, { ok: true });
  }

  // ----- الطلبات -----
  if (p === "/api/order") {
    if (!playerOnly()) return;
    const reqItems = Array.isArray(body.items) && body.items.length
      ? body.items : (body.photoIds || []).map((id) => ({ photoId: id, grade: false }));
    const gradeById = new Map(reqItems.map((i) => [Number(i.photoId), Boolean(i.grade)]));
    const ids = [...new Set(reqItems.map((i) => Number(i.photoId)))];
    const photos = ids.map((id) => db.photos.find((x) => x.id === id && x.published)).filter(Boolean);
    if (!photos.length) return sendJson(res, 400, { error: "اختر صورة واحدة على الأقل" });
    const min = db.settings.minOrderPhotos;
    // استثناء: شراء كل صور اللاعب (برقم قميصه) في مباراة واحدة
    let completeSet = false;
    if (body.completeSet && body.completeSet.albumId && body.completeSet.jersey != null) {
      const all = db.photos.filter((x) => x.published && x.albumId === body.completeSet.albumId && x.numbers.includes(Number(body.completeSet.jersey)));
      completeSet = all.length > 0 && all.every((x) => ids.includes(x.id));
    }
    if (photos.length < min && !completeSet)
      return sendJson(res, 400, { error: `الحد الأدنى للطلب ${min} صور — في سلتك ${photos.length}. أضف ${min - photos.length} صورة أخرى أو اشترِ كل صورك في المباراة.` });
    const items = photos.map((x) => ({ photoId: x.id, grade: Boolean(gradeById.get(x.id)) }));
    const order = {
      id: db.nextId.order++, playerId: user.player.id, playerName: user.player.name, phone: user.player.phone,
      photoIds: photos.map((x) => x.id), items,
      totalFils: items.reduce((sum, i) => sum + db.settings.priceFils + (i.grade ? db.settings.gradeExtraFils : 0), 0),
      proofFile: null, proofUploadedAt: null,
      status: "pending", completeSet, createdAt: new Date().toISOString(), confirmedAt: null,
    };
    db.orders.push(order); saveDb();
    const payment = await createPaymentSession(order).catch((e) => ({ mode: "manual", error: e.message }));
    return sendJson(res, 200, { order, payment });
  }
  if (p === "/api/order-proof") {
    if (!playerOnly()) return;
    const order = db.orders.find((o) => o.id === Number(body.orderId) && o.playerId === user.player.id);
    if (!order) return sendJson(res, 404, { error: "الطلب غير موجود" });
    const m = String(body.dataUrl || "").match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/);
    if (!m) return sendJson(res, 400, { error: "أرسل صورة إثبات الدفع بصيغة JPG أو PNG" });
    const ext = m[1] === "png" ? "png" : m[1] === "webp" ? "webp" : "jpg";
    order.proofFile = `order-${order.id}.${ext}`;
    fs.writeFileSync(path.join(PROOFS, order.proofFile), Buffer.from(m[2], "base64"));
    order.proofUploadedAt = new Date().toISOString();
    saveDb(); return sendJson(res, 200, { ok: true, order });
  }
  const proofDl = p.match(/^\/api\/admin\/proof\/(\d+)$/);
  if (proofDl) {
    if (!ownerOnly()) return;
    const order = db.orders.find((o) => o.id === Number(proofDl[1]));
    if (!order || !order.proofFile) return sendJson(res, 404, { error: "لا يوجد إثبات دفع لهذا الطلب" });
    const file = path.join(PROOFS, path.basename(order.proofFile));
    if (!fs.existsSync(file)) return sendJson(res, 404, { error: "ملف الإثبات غير موجود" });
    const type = file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg";
    res.writeHead(200, { "Content-Type": type });
    return fs.createReadStream(file).pipe(res);
  }
  const dl = p.match(/^\/api\/download\/(\d+)$/);
  if (dl) {
    const photo = db.photos.find((x) => x.id === Number(dl[1]));
    if (!photo) return sendJson(res, 404, { error: "الصورة غير موجودة" });
    const allowed = user && (user.role === "owner" ||
      db.orders.some((o) => o.playerId === user.player.id && o.status === "confirmed" && o.photoIds.includes(photo.id)));
    if (!allowed) return sendJson(res, 403, { error: "التحميل يفتح بعد تأكيد الدفع" });
    const wantGrade = url.searchParams.get("grade") === "1";
    if (wantGrade) {
      const gradeAllowed = user.role === "owner" || db.orders.some((o) =>
        o.playerId === user.player.id && o.status === "confirmed" &&
        (o.items || []).some((i) => i.photoId === photo.id && i.grade));
      if (!gradeAllowed) return sendJson(res, 403, { error: "النسخة المعدّلة الألوان غير مشتراة" });
      const gradedFile = path.join(GRADED, `photo-${photo.id}.jpg`);
      const ok = await makeGraded(path.join(ORIGINALS, photo.file), gradedFile);
      if (!ok) return sendJson(res, 500, { error: "تعذّر تجهيز النسخة المعدّلة، جرّب لاحقًا" });
      res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Disposition": `attachment; filename="alwani-${photo.id}-graded.jpg"` });
      return fs.createReadStream(gradedFile).pipe(res);
    }
    const file = path.join(ORIGINALS, photo.file);
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Disposition": `attachment; filename="alwani-${photo.id}.jpg"` });
    return fs.createReadStream(file).pipe(res);
  }

  // ----- لوحة المالك -----
  if (p === "/api/admin/dashboard") {
    if (!ownerOnly()) return;
    const confirmed = db.orders.filter((o) => o.status === "confirmed");
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const sum = (list) => list.reduce((s, o) => s + o.totalFils, 0);
    return sendJson(res, 200, {
      buyers: new Set(confirmed.map((o) => o.playerId)).size,
      players: db.players.length,
      earningsTodayFils: sum(confirmed.filter((o) => (o.confirmedAt || "").startsWith(today))),
      earningsMonthFils: sum(confirmed.filter((o) => (o.confirmedAt || "").startsWith(month))),
      earningsTotalFils: sum(confirmed),
      orders: [...db.orders].reverse(),
      settings: db.settings, payment: paymentConfig(),
    });
  }
  if (p === "/api/admin/settings") {
    if (!ownerOnly()) return;
    if (body.priceFils != null) db.settings.priceFils = Math.max(0, Number(body.priceFils));
    if (body.gradeExtraFils != null) db.settings.gradeExtraFils = Math.max(0, Number(body.gradeExtraFils));
    if (body.minOrderPhotos != null) db.settings.minOrderPhotos = Math.max(1, Number(body.minOrderPhotos));
    saveDb(); return sendJson(res, 200, { settings: db.settings });
  }
  if (p === "/api/admin/album") {
    if (!ownerOnly()) return;
    if (body.id) {
      const a = db.albums.find((x) => x.id === body.id);
      if (!a) return sendJson(res, 404, { error: "الألبوم غير موجود" });
      Object.assign(a, { title: body.title ?? a.title, homeTeam: body.homeTeam ?? a.homeTeam, awayTeam: body.awayTeam ?? a.awayTeam, matchDate: body.matchDate ?? a.matchDate, venue: body.venue ?? a.venue, published: body.published ?? a.published });
      saveDb(); return sendJson(res, 200, { album: a });
    }
    const a = { id: db.nextId.album++, title: body.title || "مباراة جديدة", homeTeam: body.homeTeam || "", awayTeam: body.awayTeam || "", matchDate: body.matchDate || null, venue: body.venue || null, published: body.published !== false, createdAt: new Date().toISOString() };
    db.albums.push(a);
    notifyAll(`صور جديدة: ${a.title}`, "ابحث برقم قميصك واختر صورك.", a.id);
    saveDb(); return sendJson(res, 200, { album: a });
  }
  if (p === "/api/admin/album-delete") {
    if (!ownerOnly()) return;
    const photos = db.photos.filter((x) => x.albumId === body.id);
    if (photos.some((x) => db.orders.some((o) => o.photoIds.includes(x.id))))
      return sendJson(res, 400, { error: "لا يمكن حذف ألبوم فيه صور مطلوبة" });
    for (const x of photos) { try { fs.unlinkSync(path.join(ORIGINALS, x.file)); fs.unlinkSync(path.join(PREVIEWS, x.file)); fs.unlinkSync(path.join(GRADED, `photo-${x.id}.jpg`)); } catch {} }
    db.photos = db.photos.filter((x) => x.albumId !== body.id);
    db.albums = db.albums.filter((x) => x.id !== body.id);
    saveDb(); return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/admin/upload") {
    if (!ownerOnly()) return;
    const album = db.albums.find((a) => a.id === body.albumId);
    if (!album) return sendJson(res, 404, { error: "الألبوم غير موجود" });
    const m = String(body.dataUrl || "").match(/^data:image\/(jpeg|jpg|png|heic|heif);base64,(.+)$/);
    if (!m) return sendJson(res, 400, { error: "صيغة الصورة غير مدعومة (JPG/PNG/HEIC)" });
    const id = db.nextId.photo++;
    const ext = m[1] === "png" ? "png" : "jpg";
    const file = `photo-${id}.${ext}`;
    fs.writeFileSync(path.join(ORIGINALS, file), Buffer.from(m[2], "base64"));
    await makePreview(path.join(ORIGINALS, file), path.join(PREVIEWS, file));
    const photo = {
      id, albumId: album.id, file,
      numbers: Array.isArray(body.numbers) ? body.numbers.map(Number).filter((n) => !isNaN(n)) : [],
      colors: body.colors || [], description: body.description || "",
      published: true, createdAt: new Date().toISOString(),
    };
    db.photos.push(photo);
    if (body.notify) notifyAll(`صور جديدة: ${album.title}`, "نزلت صور جديدة من المباراة — ابحث برقم قميصك.", album.id);
    saveDb(); return sendJson(res, 200, { photo: publicPhoto(photo) });
  }
  if (p === "/api/admin/photo") {
    if (!ownerOnly()) return;
    const photo = db.photos.find((x) => x.id === body.id);
    if (!photo) return sendJson(res, 404, { error: "الصورة غير موجودة" });
    if (body.numbers != null) photo.numbers = body.numbers.map(Number).filter((n) => !isNaN(n));
    if (body.description != null) photo.description = body.description;
    if (body.colors != null) photo.colors = body.colors;
    if (body.published != null) photo.published = body.published;
    saveDb(); return sendJson(res, 200, { photo: publicPhoto(photo) });
  }
  if (p === "/api/admin/photo-delete") {
    if (!ownerOnly()) return;
    const photo = db.photos.find((x) => x.id === body.id);
    if (!photo) return sendJson(res, 404, { error: "الصورة غير موجودة" });
    if (db.orders.some((o) => o.photoIds.includes(photo.id)))
      return sendJson(res, 400, { error: "لا يمكن حذف صورة مطلوبة" });
    try { fs.unlinkSync(path.join(ORIGINALS, photo.file)); fs.unlinkSync(path.join(PREVIEWS, photo.file)); fs.unlinkSync(path.join(GRADED, `photo-${photo.id}.jpg`)); } catch {}
    db.photos = db.photos.filter((x) => x.id !== photo.id);
    saveDb(); return sendJson(res, 200, { ok: true });
  }
  if (p === "/api/admin/order") {
    if (!ownerOnly()) return;
    const order = db.orders.find((o) => o.id === body.id);
    if (!order) return sendJson(res, 404, { error: "الطلب غير موجود" });
    if (body.action === "confirm") { order.status = "confirmed"; order.confirmedAt = new Date().toISOString(); }
    if (body.action === "cancel" && order.status === "pending") order.status = "cancelled";
    saveDb(); return sendJson(res, 200, { order });
  }
  return sendJson(res, 404, { error: "غير موجود" });
}

// ---------- خادم الملفات ----------
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml" };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (url.pathname.startsWith("/previews/")) {
      const file = path.basename(url.pathname);
      const full = path.join(PREVIEWS, file);
      if (!fs.existsSync(full)) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" });
      return fs.createReadStream(full).pipe(res);
    }
    // الأصول الأصلية لا تُقدَّم مباشرة أبدًا — فقط عبر /api/download بعد الشراء
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const full = path.join(__dirname, "public", path.normalize(rel));
    if (!full.startsWith(path.join(__dirname, "public")) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("غير موجود");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream" });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: "حدث خطأ في الخادم" });
  }
});
server.listen(PORT, () => console.log(`ALWANI PHOTO يعمل على http://localhost:${PORT}`));
