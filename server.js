require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
const db = new Database(process.env.DB_FILE || "thecut.db");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','barber')),
 shop_name TEXT, slug TEXT UNIQUE, phone TEXT, active INTEGER DEFAULT 1,
 expires_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS customers (
 id INTEGER PRIMARY KEY AUTOINCREMENT, barber_id INTEGER NOT NULL,
 phone TEXT NOT NULL, points INTEGER DEFAULT 0,
 UNIQUE(barber_id, phone), FOREIGN KEY(barber_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS visit_codes (
 code TEXT PRIMARY KEY, barber_id INTEGER NOT NULL, used INTEGER DEFAULT 0,
 created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(barber_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS payments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, barber_id INTEGER NOT NULL,
 razorpay_order_id TEXT UNIQUE, razorpay_payment_id TEXT,
 amount INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

const ownerEmail = (process.env.OWNER_EMAIL || "owner@thecut.local").toLowerCase();
const ownerPhone = String(process.env.OWNER_PHONE || "").trim();
const ownerPassword = process.env.OWNER_PASSWORD || "ChangeThisOwnerPassword123!";
if (!db.prepare("SELECT id FROM users WHERE email=?").get(ownerEmail)) {
  db.prepare("INSERT INTO users(email,password_hash,role,phone,active) VALUES(?,?,?, ?,1)")
    .run(ownerEmail, bcrypt.hashSync(ownerPassword, 12), "owner", ownerPhone);
  console.log("Initial owner created. Use your configured mobile number and owner password.");
} else if (ownerPhone) {
  db.prepare("UPDATE users SET phone=? WHERE email=? AND role='owner'").run(ownerPhone, ownerEmail);
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: "." }),
  secret: process.env.SESSION_SECRET || "replace-this-session-secret",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8*60*60*1000 }
}));
app.use("/api", rateLimit({ windowMs: 15*60*1000, limit: 180 }));
app.use(express.static("public"));

const getUser = req => req.session.user || null;
const auth = (req,res,next) => getUser(req) ? next() : res.status(401).json({error:"Please log in."});
const ownerOnly = (req,res,next) => getUser(req)?.role === "owner" ? next() : res.status(403).json({error:"Owner access only."});
const barberOnly = (req,res,next) => getUser(req)?.role === "barber" ? next() : res.status(403).json({error:"Barber access only."});
const slugify = s => s.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,45);
const isPaidAndActive = u => u && u.active && u.expires_at && new Date(u.expires_at) > new Date();

app.post("/api/login", async (req,res) => {
 const identity=String(req.body.identity||req.body.email||"").trim();
 const password=String(req.body.password||"");
 const u=db.prepare("SELECT * FROM users WHERE (email=? OR (role='owner' AND phone=?))").get(identity.toLowerCase(), identity);
 if(!u || !bcrypt.compareSync(password,u.password_hash)) return res.status(401).json({error:"Incorrect email or password."});
 if(u.role==="barber" && !u.active) return res.status(403).json({error:"Your account is paused. Contact the platform owner."});
 req.session.user={id:u.id,email:u.email,role:u.role};
 res.json({ok:true,role:u.role});
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me",auth,(req,res)=>{
 const u=db.prepare("SELECT id,email,role,shop_name,slug,phone,active,expires_at FROM users WHERE id=?").get(getUser(req).id);
 res.json(u);
});

app.post("/api/owner/barbers",auth,ownerOnly,(req,res)=>{
 const email=String(req.body.email||"").toLowerCase().trim();
 const password=String(req.body.password||"");
 const shop=String(req.body.shop_name||"").trim();
 const phone=String(req.body.phone||"").trim();
 const slug=slugify(req.body.slug||shop);
 if(!email.includes("@") || password.length<10 || !shop || !slug) return res.status(400).json({error:"Enter a valid email, shop name, slug and password (10+ characters)."});
 try {
  const info=db.prepare("INSERT INTO users(email,password_hash,role,shop_name,slug,phone,active,expires_at) VALUES(?,?, 'barber',?,?,?,1,NULL)")
    .run(email,bcrypt.hashSync(password,12),shop,slug,phone);
  res.json({ok:true,id:info.lastInsertRowid,slug});
 } catch(e){res.status(409).json({error:"Email or shop URL is already in use."});}
});
app.get("/api/owner/barbers",auth,ownerOnly,(req,res)=>{
 res.json(db.prepare("SELECT id,email,shop_name,slug,phone,active,expires_at FROM users WHERE role='barber' ORDER BY id DESC").all());
});
app.patch("/api/owner/barbers/:id",auth,ownerOnly,(req,res)=>{
 const id=Number(req.params.id), active=req.body.active?1:0;
 const u=db.prepare("SELECT id FROM users WHERE id=? AND role='barber'").get(id);
 if(!u)return res.status(404).json({error:"Barber not found."});
 db.prepare("UPDATE users SET active=? WHERE id=?").run(active,id);
 res.json({ok:true});
});
app.post("/api/owner/barbers/:id/extend",auth,ownerOnly,(req,res)=>{
 const id=Number(req.params.id), days=Math.min(365,Math.max(1,Number(req.body.days)||30));
 const u=db.prepare("SELECT expires_at FROM users WHERE id=? AND role='barber'").get(id);
 if(!u)return res.status(404).json({error:"Barber not found."});
 const start=u.expires_at && new Date(u.expires_at)>new Date()?new Date(u.expires_at):new Date();
 start.setDate(start.getDate()+days);
 db.prepare("UPDATE users SET expires_at=?,active=1 WHERE id=?").run(start.toISOString(),id);
 res.json({ok:true,expires_at:start.toISOString()});
});

app.post("/api/barber/change-password",auth,barberOnly,(req,res)=>{
 const p=String(req.body.password||"");
 if(p.length<10)return res.status(400).json({error:"Use at least 10 characters."});
 db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(bcrypt.hashSync(p,12),getUser(req).id);
 res.json({ok:true});
});
app.post("/api/barber/profile",auth,barberOnly,(req,res)=>{
 const shop=String(req.body.shop_name||"").trim(), phone=String(req.body.phone||"").trim();
 if(!shop)return res.status(400).json({error:"Shop name is required."});
 db.prepare("UPDATE users SET shop_name=?,phone=? WHERE id=?").run(shop,phone,getUser(req).id);
 res.json({ok:true});
});
app.post("/api/barber/codes",auth,barberOnly,(req,res)=>{
 const u=db.prepare("SELECT * FROM users WHERE id=?").get(getUser(req).id);
 if(!isPaidAndActive(u))return res.status(403).json({error:"Subscription expired or account paused."});
 const code=crypto.randomBytes(4).toString("hex").toUpperCase();
 db.prepare("INSERT INTO visit_codes(code,barber_id) VALUES(?,?)").run(code,u.id);
 res.json({code});
});
app.post("/api/shop/:slug/claim",rateLimit({windowMs:15*60*1000,limit:20}), (req,res)=>{
 const u=db.prepare("SELECT * FROM users WHERE slug=? AND role='barber'").get(req.params.slug);
 if(!isPaidAndActive(u))return res.status(403).json({error:"This barber page is currently unavailable."});
 const phone=String(req.body.phone||"").trim(), code=String(req.body.code||"").trim().toUpperCase();
 if(!/^[0-9]{10}$/.test(phone))return res.status(400).json({error:"Enter a valid 10-digit mobile number."});
 const c=db.prepare("SELECT * FROM visit_codes WHERE code=? AND barber_id=?").get(code,u.id);
 if(!c)return res.status(400).json({error:"Invalid visit code."});
 if(c.used)return res.status(409).json({error:"This code has already been used."});
 const claim=db.transaction(()=>{
  db.prepare("UPDATE visit_codes SET used=1 WHERE code=? AND used=0").run(code);
  db.prepare("INSERT INTO customers(barber_id,phone,points) VALUES(?,?,1) ON CONFLICT(barber_id,phone) DO UPDATE SET points=points+1").run(u.id,phone);
  return db.prepare("SELECT points FROM customers WHERE barber_id=? AND phone=?").get(u.id,phone).points;
 });
 const points=claim();
 res.json({ok:true,points});
});
app.get("/api/shop/:slug/status",(req,res)=>{
 const u=db.prepare("SELECT shop_name,phone,active,expires_at FROM users WHERE slug=? AND role='barber'").get(req.params.slug);
 if(!u || !isPaidAndActive(u))return res.status(403).json({active:false});
 res.json({active:true,shop_name:u.shop_name,phone:u.phone});
});


app.get("/shop/:slug",(req,res)=>{
 const u=db.prepare("SELECT * FROM users WHERE slug=? AND role='barber'").get(req.params.slug);
 if(!isPaidAndActive(u))return res.status(403).send("<h2>This barber website is temporarily unavailable.</h2><p>Please contact the barber.</p>");
 res.send(shopPage(u));
});
function shopPage(u){return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#090909"><title>${esc(u.shop_name)} — Barber Shop</title><style>
:root{--gold:#d8b45a;--bg:#090909;--panel:#141414}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:#f5f1e8;font-family:Arial,sans-serif}header,section,footer{padding:28px 7%}header{border-bottom:1px solid #30291c;color:var(--gold);font-weight:900;letter-spacing:4px}.hero{text-align:center;padding:85px 7%;background:radial-gradient(ellipse at center,#3a2b12,#090909 70%)}h1{font-size:clamp(42px,9vw,76px);margin:12px 0}.gold{color:var(--gold)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:15px}.box{background:var(--panel);border:1px solid #30291c;padding:22px}.btn,button{background:var(--gold);border:0;padding:13px 18px;font-weight:bold;cursor:pointer}input{display:block;width:100%;padding:13px;margin:9px 0;background:#090909;border:1px solid #555;color:white}.muted{color:#aaa}.msg{color:var(--gold);min-height:22px}</style></head><body>
<header>${esc(u.shop_name.toUpperCase())}</header><div class="hero"><p class="gold">LOOK SHARP. FEEL CONFIDENT.</p><h1>YOUR STYLE.<br><span class="gold">YOUR RULES.</span></h1><p class="muted">Clean cuts. Fresh confidence. Every visit counts.</p>${u.phone?`<p><a class="btn" href="tel:${esc(u.phone)}">CALL / BOOK</a></p>`:""}</div>
<section><h2 class="gold">GROOMING SERVICES</h2><div class="grid"><div class="box"><h3>Haircut</h3><p class="muted">A fresh, clean style tailored to you.</p></div><div class="box"><h3>Beard Trim</h3><p class="muted">Sharp lines and a well-groomed finish.</p></div><div class="box"><h3>Hair + Beard</h3><p class="muted">A complete look, finished with care.</p></div></div></section>
<section><h2 class="gold">THE CUT REWARDS</h2><p class="muted">Enter your mobile number and the one-time code from your barber.</p><div class="box"><form id="claim"><input id="phone" placeholder="10-digit mobile number" maxlength="10" required><input id="code" placeholder="Visit code" maxlength="8" required><button>COLLECT MY POINT</button><p class="msg" id="msg"></p><p class="muted">5 visits = 1 free haircut. Ask the barber to redeem your reward.</p></form></div></section>
<footer class="muted">© ${esc(u.shop_name)} · Powered by THE CUT</footer><script>
document.getElementById('claim').addEventListener('submit',async e=>{e.preventDefault();let m=document.getElementById('msg');try{let r=await fetch('/api/shop/${u.slug}/claim',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({phone:document.getElementById('phone').value,code:document.getElementById('code').value})});let d=await r.json();m.textContent=r.ok?'Success! Your total is '+d.points+' visit point(s).':(d.error||'Could not collect point.')}catch(_){m.textContent='Network error. Try again.'}});
</script></body></html>`}
function esc(v){return String(v||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
app.get("/dashboard",(req,res)=>res.sendFile(require("path").join(__dirname,"public","dashboard.html")));
app.get("/owner",(req,res)=>res.sendFile(require("path").join(__dirname,"public","owner.html")));
const port=process.env.PORT||3000;
app.listen(port,()=>console.log("THE CUT platform running on port",port));
                        
