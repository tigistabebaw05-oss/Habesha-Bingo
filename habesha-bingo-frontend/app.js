const configuredApi = window.HABESHA_API || "";
const API = configuredApi ? `${configuredApi}/api` : "/api";
const $ = id => document.getElementById(id);
const authStorage = window.sessionStorage;
localStorage.removeItem("hulu_token");
let state = { game:null, ticket:null, called:new Set(), socket:null };

function getPlayerPlayBalance() {
  if (state.wallet) {
    if (typeof state.wallet.play_balance !== "undefined" && state.wallet.play_balance !== null) {
      const num = Number(state.wallet.play_balance);
      return isNaN(num) ? 0 : num;
    }
  }
  const tgEl = $("tgPlayBalance");
  if (tgEl && tgEl.textContent) {
    const parsed = parseFloat(tgEl.textContent.replace(/[^\d.]/g, ""));
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}
window.getPlayerPlayBalance = getPlayerPlayBalance;

function updatePlayBalanceDisplay() {
  const p = getPlayerPlayBalance();
  if (window.activeRoundPaid) {
    if ($("tgPlayBalance")) $("tgPlayBalance").textContent = money(Math.max(0, p));
    return;
  }
  const count = (typeof selectedCardNumbers !== "undefined" && selectedCardNumbers && selectedCardNumbers.size > 0)
    ? selectedCardNumbers.size
    : (window.activeRoundCardCount && window.activeRoundCardCount > 0 ? window.activeRoundCardCount : 0);
  const playBal = Math.max(0, p - (count * 8));
  if ($("tgPlayBalance")) $("tgPlayBalance").textContent = money(playBal);
}
window.updatePlayBalanceDisplay = updatePlayBalanceDisplay;

function updateAllBalanceDisplays(mainBal, playBal, vipBal) {
  const m = Number(mainBal !== undefined && mainBal !== null ? mainBal : (state.wallet?.main_balance || 0));
  const p = Number(playBal !== undefined && playBal !== null ? playBal : (state.wallet?.play_balance || 0));
  const v = Number(vipBal !== undefined && vipBal !== null ? vipBal : (state.wallet?.vip_balance || 0));
  if (!state.wallet) {
    state.wallet = { main_balance: m.toFixed(2), play_balance: p.toFixed(2), vip_balance: v.toFixed(2) };
  } else {
    state.wallet.main_balance = m.toFixed(2);
    state.wallet.play_balance = p.toFixed(2);
    state.wallet.vip_balance = v.toFixed(2);
  }
  const mainStr = money(m);
  const vipStr = money(v);
  if ($("mainBalance")) $("mainBalance").textContent = mainStr;
  if ($("tgMainBalance")) $("tgMainBalance").textContent = mainStr;
  if ($("modalMainBalance")) $("modalMainBalance").textContent = mainStr;
  if ($("vipBalance")) $("vipBalance").textContent = vipStr;
  if ($("modalVipBalance")) $("modalVipBalance").textContent = vipStr;
  updatePlayBalanceDisplay();
}
window.updateAllBalanceDisplays = updateAllBalanceDisplays;

// Auto-authenticate via auth_token URL param or Telegram WebApp initData
async function initTelegramSession() {
  const urlParams = new URLSearchParams(window.location.search);
  const authToken = urlParams.get("auth_token");
  const viewParam = urlParams.get("view");

  if (authToken) {
    authStorage.setItem("hulu_token", authToken);
    try {
      const res = await api("/me");
      if (res && res.user) {
        authStorage.setItem("hulu_role", res.user.role || "PLAYER");
        authStorage.setItem("hulu_name", res.user.name || "Player");
        state.wallet = res.wallet;
        updateAllBalanceDisplays(res.wallet?.main_balance, res.wallet?.play_balance, res.wallet?.vip_balance);
        await refresh();
        syncAuthUi();
        const bal = Number(res.wallet?.main_balance || 0);
        if (viewParam === "vip") {
          window.switchToVipRoomView();
        } else {
          if (typeof switchToCardSelectionView === "function") switchToCardSelectionView();
        }
      }
    } catch (e) {
      console.warn("Auth token load error:", e);
    }
  } else if (window.Telegram?.WebApp?.initDataUnsafe?.user) {
    const tgUser = window.Telegram.WebApp.initDataUnsafe.user;
    let needsLogin = !authStorage.getItem("hulu_token");
    if (!needsLogin) {
      try {
        const check = await api("/me");
        if (!check || !check.user) needsLogin = true;
      } catch (err) {
        needsLogin = true;
      }
    }
    if (needsLogin) {
      try {
        const resp = await fetch(`${API}/telegram/webapp-login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ initData: window.Telegram.WebApp.initData, user: tgUser })
        });
        const data = await resp.json();
        if (data && data.token) {
          authStorage.setItem("hulu_token", data.token);
          authStorage.setItem("hulu_role", data.user?.role || "PLAYER");
          authStorage.setItem("hulu_name", data.user?.name || tgUser.first_name);
          state.wallet = data.wallet;
          updateAllBalanceDisplays(data.wallet?.main_balance, data.wallet?.play_balance, data.wallet?.vip_balance);
          await refresh();
          syncAuthUi();
          const bal = Number(data.wallet?.main_balance || 0);
          if (viewParam === "vip") {
            window.switchToVipRoomView();
          } else {
            if (typeof switchToCardSelectionView === "function") switchToCardSelectionView();
          }
        }
      } catch (e) {
        console.warn("Telegram WebApp login error:", e);
      }
    } else {
      await refresh();
    }
  } else {
    if (authStorage.getItem("hulu_token")) {
      await refresh();
    }
  }
}

if (window.Telegram && window.Telegram.WebApp) {
  try {
    window.Telegram.WebApp.ready();
    window.Telegram.WebApp.expand();
    const openTgModal = () => {
      const modal = $("huluBingoWebAppModal");
      if (modal) {
        const s = (window.location.search || "") + " " + (window.location.hash || "") + " " + (window.location.href || "");
        const tgStart = window.Telegram?.WebApp?.initDataUnsafe?.start_param || "";
        modal.hidden = false;
        if (s.includes("view=vip") || s.includes("action=vip") || tgStart === "vip") {
          window.switchToVipRoomView();
        } else {
          switchToCardSelectionView();
        }
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => {
        initTelegramSession();
        openTgModal();
      });
    } else {
      initTelegramSession();
      setTimeout(openTgModal, 100);
    }
  } catch (e) {
    console.warn("Telegram WebApp init:", e);
  }
} else {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTelegramSession);
  } else {
    initTelegramSession();
  }
}

function syncAuthUi(){
  const token = authStorage.getItem("hulu_token");
  const role = String(authStorage.getItem("hulu_role")||"PLAYER").toUpperCase();
  const loginBtn = $("loginBtn");
  const adminBtn = $("adminDashBtn");
  const ownerBtn = $("ownerDashBtn");
  const adminToOwner = $("adminToOwnerBtn");
  if (loginBtn) loginBtn.textContent = token ? `Hi, ${authStorage.getItem("hulu_name") || "Player"}` : "Login";
  if (adminBtn) adminBtn.hidden = !(token && (role === "ADMIN" || role === "OWNER"));
  if (ownerBtn) ownerBtn.hidden = !(token && role === "OWNER");
  if (adminToOwner) adminToOwner.hidden = !(token && role === "OWNER");
}
window.syncAuthUi = syncAuthUi;

function navigateTo(target, updateHistory = true) {
  const token = authStorage.getItem("hulu_token");
  const role = String(authStorage.getItem("hulu_role") || "PLAYER").toUpperCase();

  if (target === "owner") {
    if ($("playerApp")) $("playerApp").hidden = true;
    if ($("adminApp")) $("adminApp").hidden = true;
    if ($("ownerApp")) $("ownerApp").hidden = false;
    if (updateHistory && window.location.pathname !== "/owner") {
      window.history.pushState({ route: "owner" }, "", "/owner");
    }
    if (!token || role !== "OWNER") {
      openAuth("login");
      if ($("authPhone") && !$("authPhone").value) $("authPhone").value = "0951666750";
      toast("Please log in with Owner account");
      return;
    }
    if ($("authBackdrop")) $("authBackdrop").hidden = true;
    if (typeof window.showOwnerDashboard === "function") {
      window.showOwnerDashboard();
    } else if (typeof window.loadOwnerDashboard === "function") {
      window.loadOwnerDashboard();
    }
    syncAuthUi();
  } else if (target === "admin") {
    if ($("playerApp")) $("playerApp").hidden = true;
    if ($("adminApp")) $("adminApp").hidden = false;
    if ($("ownerApp")) $("ownerApp").hidden = true;
    if (updateHistory && window.location.pathname !== "/admin") {
      window.history.pushState({ route: "admin" }, "", "/admin");
    }
    if (!token || (role !== "ADMIN" && role !== "OWNER")) {
      openAuth("login");
      if ($("authPhone") && !$("authPhone").value) $("authPhone").value = "0919307468";
      toast("Please log in with Admin account");
      return;
    }
    if ($("authBackdrop")) $("authBackdrop").hidden = true;
    if (typeof window.showDashboard === "function") {
      window.showDashboard();
    } else if (typeof window.loadDashboard === "function") {
      if (document.getElementById("dashboard")) document.getElementById("dashboard").hidden = false;
      window.loadDashboard();
    }
    syncAuthUi();
  } else {
    if ($("playerApp")) $("playerApp").hidden = false;
    if ($("adminApp")) $("adminApp").hidden = true;
    if ($("ownerApp")) $("ownerApp").hidden = true;
    if (updateHistory && window.location.pathname !== "/") {
      window.history.pushState({ route: "player" }, "", "/");
    }
    syncAuthUi();
  }
}
window.navigateTo = navigateTo;

function redirectByRole(role) {
  const normalized = String(role || "PLAYER").toUpperCase();
  authStorage.setItem("hulu_role", normalized);
  if (normalized === "OWNER") {
    navigateTo("owner", true);
    return true;
  } else if (normalized === "ADMIN") {
    navigateTo("admin", true);
    return true;
  } else {
    navigateTo("player", true);
    return false;
  }
}
window.redirectByRole = redirectByRole;

function handleInitialRoute() {
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  const token = authStorage.getItem("hulu_token");
  const role = String(authStorage.getItem("hulu_role") || "PLAYER").toUpperCase();
  const isOwnerPath = path === "/owner" || path.endsWith("/owner") || hash === "#owner";
  const isAdminPath = path === "/admin" || path.endsWith("/admin") || hash === "#admin";

  if (isOwnerPath) {
    navigateTo("owner", false);
  } else if (isAdminPath) {
    navigateTo("admin", false);
  } else {
    if (token && role === "OWNER") {
      navigateTo("owner", true);
    } else if (token && role === "ADMIN") {
      navigateTo("admin", true);
    } else {
      navigateTo("player", false);
    }
  }
}

function toast(message,error=false){
  const x=document.createElement("div"); x.className="toast"+(error?" error":""); x.textContent=message;
  document.body.appendChild(x); setTimeout(()=>x.remove(),2800);
}
async function api(path, options={}){
  const token=authStorage.getItem("hulu_token");
  const headers={"Content-Type":"application/json",...(options.headers||{})};
  if(token) headers.Authorization=`Bearer ${token}`;
  let r;
  try{r=await fetch(API+path,{...options,headers})}
  catch{throw new Error("Cannot connect to the API. Check that the backend is running and API_BASE_URL is configured.")}
  const d=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(d.error||"Request failed");
  return d;
}
function money(v){return `${Number(v||0).toFixed(2)} ETB`}

let guestCartela = null;
function getGuestCartela(){
  if(!guestCartela){
    const a = Array.from({length:75}, (_,i)=>i+1);
    for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
    guestCartela = [a.slice(0,5), a.slice(5,10), a.slice(10,15), a.slice(15,20), a.slice(20,25)];
  }
  return guestCartela;
}

let currentWithdrawableAmount = 0;

async function loadPlayerWithdrawals() {
  const tbody = $("playerWithdrawalsTableBody");
  if (!tbody) return;
  const token = authStorage.getItem("hulu_token");
  if (!token) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:16px; color:var(--habesha-muted);">የወጪ ታሪክዎን ለማየት እባክዎ ይግቡ (Please login to view history)</td></tr>`;
    return;
  }
  try {
    const res = await api("/wallet/withdrawals").catch(() => null);
    if (!res || !Array.isArray(res.withdrawals) || !res.withdrawals.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:16px; color:var(--habesha-muted);">እስካሁን ምንም የወጪ ጥያቄ የለም (No withdrawal requests yet)</td></tr>`;
      return;
    }
    tbody.innerHTML = res.withdrawals.map(w => {
      const st = (w.status || "pending").toLowerCase();
      let badge = `<span style="background:rgba(245,158,11,0.15); color:#f59e0b; padding:2px 8px; border-radius:4px; font-weight:600; font-size:11px;">PENDING</span>`;
      if (st === "approved") {
        badge = `<span style="background:rgba(59,130,246,0.15); color:#3b82f6; padding:2px 8px; border-radius:4px; font-weight:600; font-size:11px;">APPROVED</span>`;
      } else if (st === "completed") {
        badge = `<span style="background:rgba(16,185,129,0.15); color:#10b981; padding:2px 8px; border-radius:4px; font-weight:600; font-size:11px;">✓ COMPLETED</span>`;
      } else if (st === "rejected") {
        badge = `<span style="background:rgba(239,68,68,0.15); color:#ef4444; padding:2px 8px; border-radius:4px; font-weight:600; font-size:11px;" title="${escapeHtml(w.failure_reason || 'Rejected')}">REFUNDED</span>`;
      }
      const dt = w.created_at ? new Date(w.created_at).toLocaleDateString() : "—";
      const amt = Number(w.display_amount || Math.abs(w.amount || 0)).toFixed(2);
      return `<tr>
        <td><strong style="color:var(--habesha-gold);">${amt} ETB</strong></td>
        <td>${escapeHtml(w.method || "TeleBirr")}</td>
        <td><code>${escapeHtml(w.reference || "—")}</code></td>
        <td>${escapeHtml(w.account_name || "—")}</td>
        <td><small style="color:var(--habesha-muted);">${escapeHtml(dt)}</small></td>
        <td>${badge}</td>
      </tr>`;
    }).join("");
  } catch (err) {
    console.warn("Could not load player withdrawals:", err.message);
  }
}

async function refresh(){
  try{
    const w=await api("/me").catch(()=>null);
    if(w){
      state.user = w.user;
      state.wallet = w.wallet;
      const role=String(w.user.role||"PLAYER").toUpperCase();
      authStorage.setItem("hulu_role", role);
      authStorage.setItem("hulu_name", w.user.name);
      syncAuthUi();
      if ((role === "ADMIN" || role === "OWNER") && (($("adminApp") && !$("adminApp").hidden) || ($("ownerApp") && !$("ownerApp").hidden))) {
        return;
      }
      $("loginBtn").textContent=`Hi, ${w.user.name}`;
      if (state.socket && state.socket.connected && w.user?.id) {
        state.socket.emit("auth_user", w.user.id);
      }
      updateAllBalanceDisplays(w.wallet?.main_balance, w.wallet?.play_balance, w.wallet?.vip_balance);

      // Populate KYC name default if empty
      if ($("withdrawAccountNameInput") && !$("withdrawAccountNameInput").value) {
        $("withdrawAccountNameInput").value = w.user.name || "";
      }
      if ($("modalWithdrawAccountNameInput") && !$("modalWithdrawAccountNameInput").value) {
        $("modalWithdrawAccountNameInput").value = w.user.name || "";
      }

      // Fetch official withdrawable balance
      try {
        const withRes = await api("/wallet/withdrawable");
        if (withRes) {
          currentWithdrawableAmount = Number(withRes.withdrawable_balance || 0);
          if ($("withdrawableBalance")) $("withdrawableBalance").textContent = money(currentWithdrawableAmount);
          if ($("modalWithdrawableBal")) $("modalWithdrawableBal").textContent = money(currentWithdrawableAmount);
          if ($("minWithdrawalLabel")) $("minWithdrawalLabel").textContent = `${withRes.min_withdrawal || 100} ETB`;
          const pend = Number(withRes.pending_withdrawals || 0);
          if ($("pendingWithdrawalBadge")) {
            if (pend > 0) {
              $("pendingWithdrawalBadge").textContent = `${pend.toFixed(2)} ETB በመጠባበቅ ላይ`;
              $("pendingWithdrawalBadge").style.display = "inline-block";
            } else {
              $("pendingWithdrawalBadge").style.display = "none";
            }
          }
        }
      } catch (_) {}

      // Load player's withdrawal requests
      loadPlayerWithdrawals();
    } else {
      syncAuthUi();
    }
    const d=await api("/game");
    state.game=d.game; state.ticket=d.ticket; state.called=new Set(d.game?.called_numbers||[]);
    drawGame(); updateHero();
    const wins=await api("/winners").catch(()=>[]);
    if(wins) drawWinners(wins);
  }catch(e){console.log(e.message)}
}
function updateHero(){
  if(!state.game)return;
  $("heroPrize").innerHTML=`${Number(state.game.prize_pool||0).toFixed(0)} <small>ETB</small>`;
  $("heroPlayers").textContent=state.game.players||0;
  $("players").textContent=state.game.players||0;
  $("prizePool").textContent=money(state.game.prize_pool);
  $("gameStatus").textContent=(state.game.status||"waiting").toUpperCase();
  $("currentNumber").textContent=state.game.current_number||"—";
  if (typeof syncHuluWebApp === "function") syncHuluWebApp();
}
function drawGame(){
  if(!state.game)return;
  if (typeof syncHuluWebApp === "function") syncHuluWebApp();
  const called=state.called;
  $("calledNumbers").innerHTML=(state.game.called_numbers||[]).filter(n=>Number.isInteger(Number(n))&&Number(n)>=1&&Number(n)<=600).slice().reverse().slice(0,28).map((n,i)=>`<span class="ball ${i===0?"last":""}">${escapeHtml(n)}</span>`).join("")||`<span class="empty">No numbers called yet</span>`;
  $("numberBoard").innerHTML=Array.from({length:150},(_,i)=>`<div class="${called.has(i+1)?"called":""}">${i+1}</div>`).join("");
  const cartela = state.ticket || getGuestCartela();
  $("ticket").innerHTML=cartela.flat().filter(n=>Number.isInteger(Number(n))&&Number(n)>=1&&Number(n)<=600).map(n=>`<div class="${called.has(n)?"marked":""}">${escapeHtml(n)}</div>`).join("");
  if(state.ticket){
    $("joinBtn").disabled=true; $("joinBtn").textContent="Joined — Good Luck!";
  }else{
    $("joinBtn").disabled=false; $("joinBtn").textContent="Join Game — 10 ETB";
  }
}
function drawWinners(list){
  const box=$("winnersGrid");
  if(!list||!list.length){box.innerHTML=`<div class="empty-card">No completed games yet.</div>`;return}
  box.innerHTML=list.map(x=>`<div class="winner-card"><small>GAME #${x.id}</small><h3>${escapeHtml(x.name||"Player")}</h3><strong>${money(x.pool)}</strong><p>Grand winner</p></div>`).join("");
}
function escapeHtml(v){return String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]))}

$("joinBtn").addEventListener("click", async () => {
  try {
    const modal = $("huluBingoWebAppModal");
    if (modal) {
      modal.hidden = false;
      if (typeof switchToCardSelectionView === "function") {
        switchToCardSelectionView();
      }
    } else {
      if (typeof switchToLiveGameView === "function") {
        switchToLiveGameView();
      }
    }
  } catch(e) {
    toast(e.message, true);
  }
});
$("playBtn").addEventListener("click", () => {
  const modal = $("huluBingoWebAppModal");
  if (modal) {
    modal.hidden = false;
    switchToCardSelectionView();
  } else {
    document.querySelector("#game")?.scrollIntoView({behavior:"smooth"});
  }
});
$("howBtn").addEventListener("click",()=>document.querySelector("#how").scrollIntoView({behavior:"smooth"}));
let authMode="login";
function openAuth(mode="register"){
  authMode=mode;
  updateAuthDialog();
  $("authBackdrop").hidden=false;
  $("authForm").elements.phone.focus();
}
function updateAuthDialog(){
  const register=authMode==="register";
  const request=authMode==="request",reset=authMode==="reset";
  $("authTitle").textContent=register?"Create account":request?"Reset password":reset?"Choose a new password":"Login";
  $("authPrompt").textContent=register?"Register to play and manage your wallet.":request?"Enter your phone number to request a reset token.":reset?"Enter the reset token and a new password.":"Use your phone number and password to continue.";
  $("nameField").hidden=!register;
  $("passwordField").hidden=register||request||reset;
  $("resetTokenField").hidden=!reset;
  $("resetPasswordField").hidden=!reset;
  $("authForm").elements.name.required=register;
  $("authForm").elements.password.required=!(register||request||reset);
  $("authForm").elements.resetToken.required=reset;
  $("authForm").elements.resetPassword.required=reset;
  $("authForm").elements.password.autocomplete=register?"new-password":"current-password";
  $("authSubmit").textContent=register?"Create account":request?"Request reset":reset?"Reset password":"Login";
  $("authSwitch").hidden=request||reset;
  $("authSwitch").textContent=register?"I already have an account":"Create an account";
  $("authForgot").hidden=register||request||reset;
}
async function logout(){
  try{if(authStorage.getItem("hulu_token"))await api("/logout",{method:"POST"})}catch{}
  authStorage.removeItem("hulu_token"); authStorage.removeItem("hulu_role"); authStorage.removeItem("hulu_name");
  $("loginBtn").textContent="Login"; syncAuthUi(); navigateTo("player", true); toast("Logged out");
}
const loginButton=$("loginBtn"),freshLoginButton=loginButton.cloneNode(true);
loginButton.replaceWith(freshLoginButton);
$("loginBtn").addEventListener("click",()=>authStorage.getItem("hulu_token")?logout():openAuth("register"));
$("adminDashBtn").addEventListener("click",()=>navigateTo("admin", true));
if ($("ownerDashBtn")) $("ownerDashBtn").addEventListener("click",()=>navigateTo("owner", true));
if ($("adminToOwnerBtn")) $("adminToOwnerBtn").addEventListener("click",()=>navigateTo("owner", true));
document.querySelector('a[href="#account"]').addEventListener("click",e=>{e.preventDefault();openAuth("register")});
$("authClose").addEventListener("click",()=>$("authBackdrop").hidden=true);
document.querySelectorAll("[data-step-action]").forEach(step=>{
  const activate=()=>step.dataset.stepAction==="account"?openAuth("register"):document.querySelector(`#${step.dataset.stepAction}`).scrollIntoView({behavior:"smooth"});
  step.addEventListener("click",activate);
  step.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();activate()}});
});
$("authBackdrop").addEventListener("click",e=>{if(e.target.id==="authBackdrop")e.currentTarget.hidden=true});
$("authSwitch").addEventListener("click",()=>{authMode=authMode==="login"?"register":"login";updateAuthDialog()});
$("authForgot").addEventListener("click",()=>{authMode="request";updateAuthDialog();$("authForm").elements.phone.focus()});
$("authForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const form=new FormData(e.target), values=Object.fromEntries(form);
  const mode=authMode,path=mode==="register"?"/register":mode==="request"?"/password-reset/request":mode==="reset"?"/password-reset/confirm":"/login";
  const body=mode==="reset"?{token:values.resetToken,password:values.resetPassword}:values;
  $("authSubmit").disabled=true;
  try{
    const result=await api(path,{method:"POST",body:JSON.stringify(body)});
    if(mode==="request"){
      if(result.resetToken){$("authForm").elements.resetToken.value=result.resetToken;authMode="reset";updateAuthDialog();toast("Reset token created")}
      else toast(result.message);
    }else if(mode==="reset"){authMode="login";updateAuthDialog();toast("Password reset successfully")}
    else{
      const role = String(result.user.role || "PLAYER").toUpperCase();
      authStorage.setItem("hulu_token", result.token);
      authStorage.setItem("hulu_role", role);
      authStorage.setItem("hulu_name", result.user.name);
      $("authBackdrop").hidden=true;
      syncAuthUi();
      if (role === "OWNER") {
        toast(`Welcome Super Admin (Owner), ${result.user.name}`);
        redirectByRole(role);
        return;
      }
      if (role === "ADMIN") {
        toast(`Welcome Administrator, ${result.user.name}`);
        redirectByRole(role);
        return;
      }
      $("loginBtn").textContent=`Hi, ${result.user.name}`;
      toast(mode==="register"?"Account created":"Logged in successfully");
      redirectByRole(role);
      await refresh();
      $("game").scrollIntoView({behavior:"smooth"});
    }
  }catch(error){toast(error.message,true)}
  finally{$("authSubmit").disabled=false}
});

$("depositForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const ref = String(f.get("reference") || "").trim();
  if (!ref || ref.length < 4) {
    toast("እባክዎ ከባንክ (Telebirr/CBE) የደረሰዎትን የክፍያ ማረጋገጫ ቁጥር (TxID) ያስገቡ", true);
    return;
  }
  const button = e.target.querySelector("button");
  button.disabled = true;
  try {
    const res = await api("/wallet/deposit", {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify(Object.fromEntries(f))
    });
    if (res.wallet && res.paymentStatus === "completed") {
      updateAllBalanceDisplays(res.wallet.main_balance, res.wallet.play_balance, res.wallet.vip_balance);
    }
    await refresh();
    toast(res.message || "የገቢ ጥያቄዎ በተሳካ ሁኔታ ቀርቧል!");
    e.target.reset();
  } catch (x) {
    toast(x.message, true);
  } finally {
    button.disabled = false;
  }
});
if ($("withdrawMaxBtn")) {
  $("withdrawMaxBtn").addEventListener("click", () => {
    const amt = Math.max(100, Math.floor(currentWithdrawableAmount));
    if ($("withdrawAmountInput")) $("withdrawAmountInput").value = amt;
  });
}

if ($("refreshPlayerWithdrawalsBtn")) {
  $("refreshPlayerWithdrawalsBtn").addEventListener("click", () => {
    loadPlayerWithdrawals();
    toast("የወጪ ታሪክ ታድሷል (History refreshed)");
  });
}

if ($("withdrawForm")) {
  $("withdrawForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const amountVal = Number(f.get("amount") || 0);
    const methodVal = f.get("method") || "TeleBirr";
    const accountVal = String(f.get("account") || "").trim();
    const accountNameVal = String(f.get("account_name") || "").trim();
    const isAdultVal = f.get("is_adult") === "on" || f.get("is_adult") === "true";

    if (!isAdultVal) {
      toast("እድሜዎ ከ18 ዓመት በላይ መሆኑን ያረጋግጡ (18+ confirmation required)", true);
      return;
    }
    if (amountVal < 100) {
      toast("ዝቅተኛው የወጪ መጠን 100 ETB ነው (Minimum withdrawal is 100 ETB)", true);
      return;
    }
    if (!accountVal || accountVal.length < 5) {
      toast("ትክክለኛ የሂሳብ ወይም የስልክ ቁጥር ያስገቡ (Valid account number required)", true);
      return;
    }
    if (!accountNameVal || accountNameVal.length < 3) {
      toast("የሂሳብ ባለቤት ሙሉ ስም ያስገቡ (Account holder name required for KYC)", true);
      return;
    }
    if (amountVal > currentWithdrawableAmount && currentWithdrawableAmount > 0) {
      toast(`በቂ ሊወጣ የሚችል ቀሪ ሂሳብ የለዎትም! ያለዎት፡ ${currentWithdrawableAmount.toFixed(2)} ETB`, true);
      return;
    }

    const button = e.target.querySelector("button[type=submit]") || $("submitWithdrawBtn");
    if (button) button.disabled = true;
    try {
      const res = await api("/wallet/withdraw", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          amount: amountVal,
          method: methodVal,
          account: accountVal,
          account_name: accountNameVal,
          is_adult: true,
          wallet: "main"
        })
      });
      toast(res.message || `የ ${amountVal} ETB የወጪ ጥያቄ በተሳካ ሁኔታ ተመዝግቧል!`);
      e.target.reset();
      await refresh();
    } catch (x) {
      toast(x.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

function connectSocket(){
  const s=document.createElement("script");
  const socketOrigin=(configuredApi || (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1" ? "http://localhost:4000" : window.location.origin)).replace(/\/$/,"");
  s.src=`${socketOrigin}/socket.io/socket.io.js`;
  s.onload=()=>{
    state.socket=io(socketOrigin);
    state.socket.on("connect",()=>{
      state.socket.emit("room",state.game?.id);
      if (state.user?.id) state.socket.emit("auth_user", state.user.id);
    });
    state.socket.on("wallet_updated",()=>{
      refresh().catch(()=>{});
    });
    state.socket.on("update",g=>{
      const previousGameId=state.game?.id;
      if (typeof liveRoundState !== "undefined" && liveRoundState.active) {
        if (state.game && g) {
          state.game.id = g.id;
          state.game.players = g.players;
          state.game.prize_pool = g.prize_pool;
        }
        return;
      }
      state.game=g;state.called=new Set(g.called_numbers||[]);drawGame();updateHero();
      if(previousGameId!==g.id)state.socket.emit("room",g.id);
    });
    state.socket.on("finished",g=>{state.game=g;state.called=new Set(g.called_numbers||[]);drawGame();updateHero();toast(g.winner_id?"BINGO — game finished!":"Game finished")});
  };
  document.body.appendChild(s);
}
syncAuthUi();
handleInitialRoute();
window.addEventListener("popstate", () => {
  handleInitialRoute();
});
refresh().then(connectSocket);
setInterval(refresh,15000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && authStorage.getItem("hulu_token")) {
    refresh().catch(() => {});
  }
});
window.addEventListener("focus", () => {
  if (authStorage.getItem("hulu_token")) {
    refresh().catch(() => {});
  }
});

const i18nDict = {
  en: {
    navAccount: "Account", loginBtn: "Login",
    dockPlay: "Play", dockDeposit: "Deposit", dockWithdraw: "Withdraw", dockSupport: "Support",
    roomsTitle: "Available Rooms", supportTitle: "Support"
  },
  am: {
    navAccount: "አካውንት", loginBtn: "ግባ",
    dockPlay: "ጫወት", dockDeposit: "ገንዘብ አስገባ", dockWithdraw: "ገንዘብ አውጣ", dockSupport: "እገዛ",
    roomsTitle: "ያሉ ጨዋታዎች", supportTitle: "እገዛ"
  }
};
let huluLang = localStorage.getItem("hulu_lang") || "en";
function updateLang() {
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const key = el.getAttribute("data-i18n");
    if (i18nDict[huluLang] && i18nDict[huluLang][key]) {
      if (el.tagName === "INPUT") el.placeholder = i18nDict[huluLang][key];
      else el.textContent = i18nDict[huluLang][key];
    }
  });
  const btn = $("langBtn");
  if(btn) btn.textContent = huluLang === "en" ? "🌐 AM" : "🌐 EN";
}
if($("langBtn")) {
  $("langBtn").addEventListener("click", () => {
    huluLang = huluLang === "en" ? "am" : "en";
    localStorage.setItem("hulu_lang", huluLang);
    updateLang();
  });
}
updateLang();

const menuToggleBtn = document.getElementById("menuToggleBtn");
if (menuToggleBtn) {
  // Set initial state
  menuToggleBtn.innerHTML = "☰ Menu";
  menuToggleBtn.addEventListener("click", () => {
    const popup = document.getElementById("floatingMenuPopup");
    const grid = document.getElementById("telegramKeyboard");
    const chat = document.getElementById("telegramChatState");
    const depType = document.getElementById("telegramDepositTypeKeyboard");
    const depMethod = document.getElementById("telegramDepositMethodKeyboard");
    const isAnyOpen = (popup && !popup.hidden) || 
                      (grid && !grid.hidden) || 
                      (chat && !chat.hidden) ||
                      (depType && !depType.hidden) ||
                      (depMethod && !depMethod.hidden);
    
    if (isAnyOpen) {
      if (popup) popup.hidden = true;
      if (grid) grid.hidden = true;
      if (chat) chat.hidden = true;
      if (depType) depType.hidden = true;
      if (depMethod) depMethod.hidden = true;
      menuToggleBtn.innerHTML = "☰ Menu";
    } else {
      if (popup) popup.hidden = false;
      menuToggleBtn.innerHTML = "✕ Menu";
    }
  });
}

if($("menuStartBtn")) {
  $("menuStartBtn").addEventListener("click", async () => {
    $("floatingMenuPopup").hidden = true;
    if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "☰ Menu";

    let bal = Number(state.wallet?.play_balance ?? state.wallet?.main_balance ?? state.wallet?.balance ?? 0);
    const token = authStorage.getItem("hulu_token");
    if (token) {
      try {
        const me = await api("/me");
        if (me && me.wallet) {
          state.wallet = me.wallet;
          bal = Number(me.wallet.play_balance ?? me.wallet.main_balance ?? 0);
        }
      } catch(e) {}
    }

    closeAllTelegramModals();
    if (bal >= 2) {
      toast(`✅ ሂሳብዎ ${bal.toFixed(2)} ETB አለዎት! መልካም ዕድል!`);
    }
    if (typeof switchToCardSelectionView === "function") {
      switchToCardSelectionView();
    }
  });
}

if($("menuWithdrawFundBtn")) {
  $("menuWithdrawFundBtn").addEventListener("click", () => {
    if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;
    if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "☰ Menu";
    openTelegramModal("withdrawalModal");
  });
}

// Deposit Step 1 & Step 2 helpers
window.openDepositTypeKeyboard = function() {
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = true;
  if ($("telegramChatState")) $("telegramChatState").hidden = true;
  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = true;
  if ($("telegramDepositConfirmKeyboard")) $("telegramDepositConfirmKeyboard").hidden = true;
  
  const chatContainer = $("telegramDepositChatState");
  const msgBox = $("depositChatMessages");
  if (chatContainer && msgBox) {
    chatContainer.hidden = false;
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    msgBox.innerHTML = `
      <div class="chat-message bot-message" style="text-align: left; line-height: 1.6;">
        <div class="bot-msg-title" style="font-weight: bold; font-size: 15px;">📥 ገንዘብ ማስገቢያ (Deposit Fund)</div>
        <div class="bot-msg-text" style="margin-top: 6px;">
          እባክዎ የሚፈልጉትን የጨዋታ አይነት ይምረጡ:
        </div>
        <small class="msg-time">${now}</small>
      </div>
    `;
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }

  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = false;
  if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "✕ Menu";
};

window.openDepositMethodKeyboard = function() {
  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = true;
  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = false;
  if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "✕ Menu";
};

window.cancelDepositFlow = function() {
  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = true;
  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = true;
  if ($("telegramDepositConfirmKeyboard")) $("telegramDepositConfirmKeyboard").hidden = true;
  if ($("telegramDepositChatState")) $("telegramDepositChatState").hidden = true;
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = false;
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;
  if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "✕ Menu";
};

// Telegram Modals controller
const telegramModalIds = [
  "roomsModal",
  "balanceModal",
  "depositModal",
  "withdrawalModal",
  "referralModal",
  "vipModal",
  "promoterModal",
  "supportModal",
  "rulesModal",
  "rewardsModal"
];

window.closeAllTelegramModals = function() {
  if (typeof liveRoundState !== "undefined") {
    liveRoundState.active = false;
  }
  if (typeof liveGameInterval !== "undefined" && liveGameInterval) {
    clearInterval(liveGameInterval);
    liveGameInterval = null;
  }
  if (typeof liveGameTransitionTimeout !== "undefined" && liveGameTransitionTimeout) {
    clearTimeout(liveGameTransitionTimeout);
    liveGameTransitionTimeout = null;
  }
  if (typeof cardCountdownInterval !== "undefined" && cardCountdownInterval) {
    clearInterval(cardCountdownInterval);
    cardCountdownInterval = null;
  }
  if (typeof bingoAnnouncer !== "undefined" && bingoAnnouncer) {
    bingoAnnouncer.reset();
  }
  if (typeof winnersAutoRestartTimeout !== "undefined" && winnersAutoRestartTimeout) {
    clearTimeout(winnersAutoRestartTimeout);
    winnersAutoRestartTimeout = null;
  }
  telegramModalIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  if ($("vipModal")) $("vipModal").hidden = true;
  if ($("huluBingoWebAppModal")) $("huluBingoWebAppModal").hidden = true;
  if ($("huluVipRoomView")) $("huluVipRoomView").hidden = true;
  if ($("telegramVipChatState")) $("telegramVipChatState").hidden = true;
  if ($("telegramSupportChatState")) $("telegramSupportChatState").hidden = true;
  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = true;
  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = true;
  if ($("telegramDepositConfirmKeyboard")) $("telegramDepositConfirmKeyboard").hidden = true;
  if ($("telegramDepositChatState")) $("telegramDepositChatState").hidden = true;
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = false;
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;
  if ($("telegramChatState")) $("telegramChatState").hidden = true;
  if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "✕ Menu";
  document.querySelectorAll(".hulu-bottom-bar").forEach(el => el.hidden = false);
};

// Universal listener for all top and bottom Back buttons
function initAllBackButtons() {
  document.querySelectorAll(".modal-top-back-btn, .modal-bottom-back-btn, .modal-close, #chatBackBtn, #tgAppBackBtn, #tgAppCloseBtn").forEach(btn => {
    btn.onclick = function(e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      closeAllTelegramModals();
    };
  });
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initAllBackButtons);
} else {
  initAllBackButtons();
}

window.openTelegramModal = function(modalId) {
  telegramModalIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = true;
  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = true;
  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = true;
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;
  if ($("telegramChatState")) $("telegramChatState").hidden = true;

  if (modalId === "balanceModal") {
    const bal = state.wallet?.main_balance ? Number(state.wallet.main_balance).toFixed(2) + " ETB" : "0.00 ETB";
    const vipBal = state.wallet?.vip_balance ? Number(state.wallet.vip_balance).toFixed(2) + " ETB" : "0.00 ETB";
    if ($("modalMainBalance")) $("modalMainBalance").textContent = bal;
    if ($("modalVipBalance")) $("modalVipBalance").textContent = vipBal;
  } else if (modalId === "supportModal") {
    showSupportTab("new");
  } else if (modalId === "roomsModal" && typeof renderRooms === "function") {
    renderRooms();
  } else if (modalId === "depositModal") {
    if (typeof loadPaymentAccounts === "function") loadPaymentAccounts();
  }

  const target = document.getElementById(modalId);
  if (target) target.hidden = false;
};

window.copyReferralLink = function() {
  const input = $("refLinkInput");
  if (input) {
    input.select();
    if (navigator.clipboard) {
      navigator.clipboard.writeText(input.value).catch(() => {});
    }
    toast("የመጋበዣ ሊንክ ተገልብጧል (Link copied)!");
  }
};

// 1. 🎮 ይጫወቱ (Play)
if($("menuBtnPlay") || $("menuPlayBtn")) {
  const btn = $("menuBtnPlay") || $("menuPlayBtn");
  btn.addEventListener("click", () => {
    if ($("telegramKeyboard")) $("telegramKeyboard").hidden = true;
    if ($("telegramChatState")) $("telegramChatState").hidden = false;
  });
}

// Chat state Back button
if($("chatBackBtn")) {
  $("chatBackBtn").addEventListener("click", () => {
    if ($("telegramChatState")) $("telegramChatState").hidden = true;
    if ($("telegramKeyboard")) $("telegramKeyboard").hidden = false;
  });
}

// Final Play button in chat state (🎰 ተጫወት (Play))
if($("finalPlayBtn")) {
  $("finalPlayBtn").addEventListener("click", async () => {
    closeAllTelegramModals();
    let bal = Number(state.wallet?.play_balance ?? state.wallet?.main_balance ?? state.wallet?.balance ?? 0);
    const token = authStorage.getItem("hulu_token");
    if (token) {
      try {
        const me = await api("/me");
        if (me && me.wallet) {
          state.wallet = me.wallet;
          bal = Number(me.wallet.play_balance ?? me.wallet.main_balance ?? 0);
        }
      } catch(e) {}
    }

    if (bal >= 2) {
      toast(`✅ ሂሳብዎ ${bal.toFixed(2)} ETB አለዎት! መልካም ዕድል!`);
    }
    if (typeof switchToCardSelectionView === "function") {
      switchToCardSelectionView();
    }
  });
}

// 2. 💰 አሸን (Balance)
if($("menuBtnBalance")) {
  $("menuBtnBalance").addEventListener("click", () => openTelegramModal("balanceModal"));
}

// 3. 📥 በላኩት / Deposit Fund! flow
window.openDepositAmountPrompt = function(target = "🎮 Main Game") {
  window.currentDepositTarget = target;
  const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const chatContainer = $("telegramDepositChatState");
  const msgBox = $("depositChatMessages");
  if (chatContainer && msgBox) {
    chatContainer.hidden = false;
    msgBox.innerHTML += `
      <div class="chat-message user-message" style="align-self: flex-end;">
        ${escapeHtml(target)} <small class="msg-time">${now} <span style="color: #4caf50;">✓✓</span></small>
      </div>
    `;
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }

  setTimeout(() => {
    const amountStr = prompt("💸 ገቢ ለማድረግ (Deposit)\n\nእባክዎን ገቢ ማድረግ የሚፈልጉትን የብር መጠን ያስገቡ (ለምሳሌ፡ 100):", "100");
    if (!amountStr) {
      cancelDepositFlow();
      return;
    }
    const amount = parseFloat(amountStr) || 100;
    window.currentDepositAmount = amount;

    if (chatContainer && msgBox) {
      msgBox.innerHTML += `
        <div class="chat-message user-message" style="align-self: flex-end;">
          ${amount} ETB <small class="msg-time">${now} <span style="color: #4caf50;">✓✓</span></small>
        </div>
        <div class="chat-message bot-message" style="text-align: left; line-height: 1.6;">
          <div class="bot-msg-title" style="font-weight: bold; font-size: 15px;">💳 የክፍያ ዘዴ ይምረጡ (Select Payment Method)</div>
          <div class="bot-msg-text" style="margin-top: 6px;">
            ገንዘብ ገቢ (Deposit) ለማድረግ የሚፈልጉትን የክፍያ አማራጭ ይምረጡ:
          </div>
          <small class="msg-time">${now}</small>
        </div>
      `;
      chatContainer.scrollTop = chatContainer.scrollHeight;
    }

    openDepositMethodKeyboard();
  }, 100);
};

if ($("menuDepositFundBtn")) {
  $("menuDepositFundBtn").addEventListener("click", () => {
    openDepositTypeKeyboard();
  });
}

if ($("menuBtnDeposit")) {
  $("menuBtnDeposit").addEventListener("click", () => {
    openDepositTypeKeyboard();
  });
}

// Deposit Step 1 Listeners (🎮 ዋናው ጨዋታ | 💎 VIP ክፍል | አቋርጥ)
if ($("btnDepositMainGame")) {
  $("btnDepositMainGame").addEventListener("click", () => {
    openDepositAmountPrompt("🎮 Main Game");
  });
}

if ($("btnDepositVip")) {
  $("btnDepositVip").addEventListener("click", () => {
    openDepositAmountPrompt("💎 VIP ክፍል");
  });
}

if ($("btnDepositCancel1")) {
  $("btnDepositCancel1").addEventListener("click", () => {
    cancelDepositFlow();
  });
}

// Deposit Step 2 Listeners (TeleBirr, CBE Birr, MPesa, E-Birr, አቋርጥ)
if ($("btnDepositCancel2")) {
  $("btnDepositCancel2").addEventListener("click", () => {
    cancelDepositFlow();
  });
}

window.openDepositInstructionFlow = function(method = "TeleBirr") {
  window.currentDepositTarget = window.currentDepositTarget || "🎮 Main Game";
  window.currentDepositMethod = method;

  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = true;
  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = true;
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = true;
  if ($("telegramChatState")) $("telegramChatState").hidden = true;
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;

  const chatContainer = $("telegramDepositChatState");
  const msgBox = $("depositChatMessages");
  if (chatContainer && msgBox) {
    chatContainer.hidden = false;
    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    let instructionBody = "";
    let matchedAcc = null;
    if (window.activePaymentAccounts && window.activePaymentAccounts.length) {
      matchedAcc = window.activePaymentAccounts.find(a => a.method && a.method.toLowerCase().includes(method.toLowerCase().slice(0, 4)));
    }
    const accNum = matchedAcc?.account_number || (method === "MPesa" ? "0726666750" : method === "E-Birr" ? "0919307468" : "0951666750");
    const accName = (matchedAcc?.account_name === "Tirualem" ? "Abrham" : matchedAcc?.account_name) || (method === "MPesa" ? "Abrham" : method === "E-Birr" ? "Abdu" : "Abrham");

    instructionBody = `
      1. Deposite ያደረጉትን ብር በ <b>${escapeHtml(method)}</b> ወደዚህ ይላኩ:<br>
      <b>${escapeHtml(accNum)} (${escapeHtml(accName)})</b><br><br>
      2. ከባንክ የሚደርስዎትን የክፍያ ማረጋገጫ (Txn ID) ኮፒ ያድርጉ።<br><br>
      3. የደረሰዎትን Transaction ID (ወይም SMS ሙሉውን) እዚህ ጋር ይለጥፉ (Paste):
    `;

    msgBox.innerHTML += `
      <div class="chat-message user-message" style="align-self: flex-end;">
        ${escapeHtml(method)} <small class="msg-time">${now} <span style="color: #4caf50;">✓✓</span></small>
      </div>
      <div class="chat-message bot-message" style="text-align: left; line-height: 1.6;">
        <div class="bot-msg-title" style="font-weight: bold; font-size: 15px;">🔄 ክፍያ መመሪያ</div>
        <div class="bot-msg-text" style="margin-top: 6px;">
          ${instructionBody}
        </div>
        <small class="msg-time">${now}</small>
      </div>
    `;
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }

  if ($("telegramDepositConfirmKeyboard")) $("telegramDepositConfirmKeyboard").hidden = false;
  if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "✕ Menu";
};

window.confirmDepositFlow1 = async function() {
  const method = window.currentDepositMethod || "TeleBirr";
  const target = window.currentDepositTarget || "🎮 Main Game";
  const inputAmt = $("depositAmountInput") ? Number($("depositAmountInput").value) : 100;
  const amount = (inputAmt && inputAmt >= 10) ? inputAmt : (window.currentDepositAmount || 100);
  const txid = $("depositTxidInput") ? $("depositTxidInput").value.trim() : "";
  const isVip = target.toLowerCase().includes("vip");
  const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (!txid || txid.length < 4) {
    toast("እባክዎ ከባንክ (Telebirr/CBE) የደረሰዎትን የክፍያ ማረጋገጫ ቁጥር (TxID) ያስገቡ", true);
    return;
  }
  const reference = txid;

  if ($("telegramDepositConfirmKeyboard")) $("telegramDepositConfirmKeyboard").hidden = true;
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = false;

  const chatContainer = $("telegramDepositChatState");
  const msgBox = $("depositChatMessages");
  if (chatContainer && msgBox) {
    msgBox.innerHTML += `
      <div class="chat-message user-message" style="align-self: flex-end;">
        ${escapeHtml(txid)} <small class="msg-time">${now} <span style="color: #4caf50;">✓✓</span></small>
      </div>
      <div class="chat-message bot-message" style="text-align: left; line-height: 1.6;">
        <div style="font-weight: bold; color: #f59e0b; font-size: 15px;">⏳ የገቢ ጥያቄዎ ተልኳል (Awaiting Verification)</div>
        <div style="margin-top: 8px;">መጠን: <b>${amount} ETB</b><br>ዘዴ: <b>${escapeHtml(method)}</b></div>
        <div style="margin-top: 4px;">TxID: <code>${escapeHtml(reference)}</code></div>
        <div style="margin-top: 8px; color: #cbd5e1; font-size: 13px;">የላኩት ክፍያ በአስተዳዳሪው እንደተረጋገጠ (በደቂቃዎች ውስጥ) በቀጥታ ወደ ዋሌትዎ ይገባል። እናመሰግናለን!</div>
        <small class="msg-time">${now}</small>
      </div>
    `;
    chatContainer.scrollTop = chatContainer.scrollHeight;
  }

  try {
    const token = authStorage.getItem("hulu_token");
    if (token) {
      const res = await api("/wallet/deposit", {
        method: "POST",
        body: JSON.stringify({
          method: method,
          amount: amount,
          wallet: isVip ? "vip" : "play",
          reference: reference
        })
      });
      if (res && res.paymentStatus === "completed" && res.wallet) {
        state.wallet = res.wallet;
        updateAllBalanceDisplays(res.wallet.main_balance, res.wallet.play_balance, res.wallet.vip_balance);
        toast(`የ ${amount} ETB ተቀማጭ ተረጋግጧል!`);
      } else {
        toast(res.message || "የገቢ ጥያቄዎ ቀርቧል! በአስተዳዳሪው ተረጋግጦ ይገባል");
      }
      await refresh();
    }
  } catch(e) {
    toast(e.message, true);
    console.warn("Deposit note:", e.message);
  }
};

document.querySelectorAll("#telegramDepositMethodKeyboard .keyboard-btn[data-method]").forEach(btn => {
  btn.addEventListener("click", () => {
    const chosenMethod = btn.getAttribute("data-method") || btn.textContent.trim();
    openDepositInstructionFlow(chosenMethod);
  });
});

if ($("btnPasteTxid")) {
  $("btnPasteTxid").addEventListener("click", async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text && $("depositTxidInput")) {
          $("depositTxidInput").value = text.trim();
          toast("TxID ተለጥፏል (Pasted)");
        }
      } else {
        const manual = prompt("የክፍያ ማረጋገጫ (TxID / SMS) እዚህ ይለጥፉ (Paste TxID):");
        if (manual && $("depositTxidInput")) {
          $("depositTxidInput").value = manual.trim();
        }
      }
    } catch(err) {
      const manual = prompt("የክፍያ ማረጋገጫ (TxID / SMS) እዚህ ይለጥፉ (Paste TxID):");
      if (manual && $("depositTxidInput")) {
        $("depositTxidInput").value = manual.trim();
      }
    }
  });
}

if ($("btnDepositConfirm1")) {
  $("btnDepositConfirm1").addEventListener("click", () => {
    confirmDepositFlow1();
  });
}

if ($("btnDepositCancel3")) {
  $("btnDepositCancel3").addEventListener("click", () => {
    cancelDepositFlow();
  });
}

// 4. 📤 ወጪ ላኩት (Withdraw)
if($("menuBtnWithdraw")) {
  $("menuBtnWithdraw").addEventListener("click", () => openTelegramModal("withdrawalModal"));
}

// 5. 🔗 ጋር & አጋር (Referral)
if($("menuBtnReferral")) {
  $("menuBtnReferral").addEventListener("click", () => openTelegramModal("referralModal"));
}

// 6. 💎 VIP ክፍል (VIP Room)
if($("menuBtnVip")) {
  $("menuBtnVip").addEventListener("click", () => openTelegramModal("vipModal"));
}

// 7. 🌟 Special Promoter
if($("menuBtnPromoter")) {
  $("menuBtnPromoter").addEventListener("click", () => openTelegramModal("promoterModal"));
}

// 8. 🆘 እርዳታ (Support)
if($("menuBtnSupport")) {
  $("menuBtnSupport").addEventListener("click", () => openTelegramModal("supportModal"));
}

// 9. 📜 ደንቦች (Rules)
if($("menuBtnRules")) {
  $("menuBtnRules").addEventListener("click", () => openTelegramModal("rulesModal"));
}

// 10. 🎁 የተለያዩ ማስታወቂያ (Rewards)
if($("menuBtnRewards")) {
  $("menuBtnRewards").addEventListener("click", () => openTelegramModal("rewardsModal"));
}

if ($("modalDepositForm")) {
  $("modalDepositForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const amount = Number(fd.get("amount") || 50);
    const method = fd.get("method") || "TeleBirr";
    const reference = (fd.get("reference") || "").trim();
    if (!reference || reference.length < 4) {
      toast("እባክዎ ከባንክ የደረሰዎትን የክፍያ ማረጋገጫ ቁጥር (TxID / SMS) ያስገቡ", true);
      return;
    }
    const button = e.target.querySelector("button");
    if (button) button.disabled = true;
    try {
      if (authStorage.getItem("hulu_token")) {
        const res = await api("/wallet/deposit", {
          method: "POST",
          body: JSON.stringify({
            amount: amount,
            method: method,
            reference: reference,
            wallet: "play"
          })
        });
        if (res && res.paymentStatus === "completed" && res.wallet) {
          state.wallet = res.wallet;
          updateAllBalanceDisplays(res.wallet.main_balance, res.wallet.play_balance, res.wallet.vip_balance);
          toast(`የ ${amount} ETB ተቀማጭ ተረጋግጧል!`);
        } else {
          toast(res.message || "የገቢ ጥያቄዎ ቀርቧል! በአስተዳዳሪው ተረጋግጦ ይገባል");
        }
        await refresh();
      }
      closeAllTelegramModals();
      e.target.reset();
    } catch(err) {
      toast(err.message || `የ ${amount} ETB የገቢ ጥያቄ ተልኳል!`, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

if ($("modalWithdrawForm")) {
  $("modalWithdrawForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const amountVal = Number(fd.get("amount") || 100);
    const methodVal = fd.get("method") || "TeleBirr";
    const accountVal = String(fd.get("account") || "").trim();
    const accountNameVal = String(fd.get("account_name") || "").trim();
    const isAdultVal = fd.get("is_adult") === "on" || fd.get("is_adult") === "true";

    if (!isAdultVal) {
      toast("እድሜዎ ከ18 ዓመት በላይ መሆኑን ያረጋግጡ (18+ confirmation required)", true);
      return;
    }
    if (amountVal < 100) {
      toast("ዝቅተኛው የወጪ መጠን 100 ETB ነው", true);
      return;
    }
    if (!accountVal || accountVal.length < 5) {
      toast("ትክክለኛ የሂሳብ ወይም የስልክ ቁጥር ያስገቡ", true);
      return;
    }
    if (!accountNameVal || accountNameVal.length < 3) {
      toast("የሂሳብ ባለቤት ሙሉ ስም ያስገቡ", true);
      return;
    }

    const button = e.target.querySelector("button[type=submit]");
    if (button) button.disabled = true;
    try {
      if (authStorage.getItem("hulu_token")) {
        const res = await api("/wallet/withdraw", {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({
            amount: amountVal,
            method: methodVal,
            account: accountVal,
            account_name: accountNameVal,
            is_adult: true,
            wallet: "main"
          })
        });
        toast(res.message || `የ ${amountVal} ETB የወጪ ጥያቄ (${methodVal}) በተሳካ ሁኔታ ተልኳል!`);
        closeAllTelegramModals();
        e.target.reset();
        await refresh();
      } else {
        toast("እባክዎ መጀመሪያ ይግቡ (Please login)", true);
        openAuth("login");
      }
    } catch(err) {
      toast(err.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

function getBingoLetter(num) {
  const n = Number(num);
  if (n >= 1 && n <= 15) return "B";
  if (n >= 16 && n <= 30) return "I";
  if (n >= 31 && n <= 45) return "N";
  if (n >= 46 && n <= 60) return "G";
  if (n >= 61 && n <= 75) return "O";
  return "B";
}

// Amharic phonetic numbers for Bingo 1-75
const AMHARIC_NUMBERS = {
  1: "አንድ", 2: "ሁለት", 3: "ሦስት", 4: "አራት", 5: "አምስት",
  6: "ስድስት", 7: "ሰባት", 8: "ስምንት", 9: "ዘጠኝ", 10: "አስር",
  11: "አስራ አንድ", 12: "አስራ ሁለት", 13: "አስራ ሦስት", 14: "አስራ አራት", 15: "አስራ አምስት",
  16: "አስራ ስድስት", 17: "አስራ ሰባት", 18: "አስራ ስምንት", 19: "አስራ ዘጠኝ", 20: "ሃያ",
  21: "ሃያ አንድ", 22: "ሃያ ሁለት", 23: "ሃያ ሦስት", 24: "ሃያ አራት", 25: "ሃያ አምስት",
  26: "ሃያ ስድስት", 27: "ሃያ ሰባት", 28: "ሃያ ስምንት", 29: "ሃያ ዘጠኝ", 30: "ሠላሳ",
  31: "ሠላሳ አንድ", 32: "ሠላሳ ሁለት", 33: "ሠላሳ ሦስት", 34: "ሠላሳ አራት", 35: "ሠላሳ አምስት",
  36: "ሠላሳ ስድስት", 37: "ሠላሳ ሰባት", 38: "ሠላሳ ስምንት", 39: "ሠላሳ ዘጠኝ", 40: "አርባ",
  41: "አርባ አንድ", 42: "አርባ ሁለት", 43: "አርባ ሦስት", 44: "አርባ አራት", 45: "አርባ አምስት",
  46: "አርባ ስድስት", 47: "አርባ ሰባት", 48: "አርባ ስምንት", 49: "አርባ ዘጠኝ", 50: "ኃምሳ",
  51: "ኃምሳ አንድ", 52: "ኃምሳ ሁለት", 53: "ኃምሳ ሦስት", 54: "ኃምሳ አራት", 55: "ኃምሳ አምስት",
  56: "ኃምሳ ስድስት", 57: "ኃምሳ ሰባት", 58: "ኃምሳ ስምንት", 59: "ኃምሳ ዘጠኝ", 60: "ስድሳ",
  61: "ስድሳ አንድ", 62: "ስድሳ ሁለት", 63: "ስድሳ ሦስት", 64: "ስድሳ አራት", 65: "ስድሳ አምስት",
  66: "ስድሳ ስድስት", 67: "ስድሳ ሰባት", 68: "ስድሳ ስምንት", 69: "ስድሳ ዘጠኝ", 70: "ሰባ",
  71: "ሰባ አንድ", 72: "ሰባ ሁለት", 73: "ሰባ ሦስት", 74: "ሰባ አራት", 75: "ሰባ አምስት"
};

const AMHARIC_LETTERS = {
  B: "ቢ",
  I: "አይ",
  N: "ኤን",
  G: "ጂ",
  O: "ኦ"
};

class BingoAnnouncer {
  constructor() {
    this.soundEnabled = localStorage.getItem("habesha_bingo_sound") !== "false";
    this.audioCtx = null;
    this.lastCalledNumber = null;
    this.currentUtterance = null;
    this.speakDelayTimer = null;
    this.announceSpeechTimer = null;
    this.voiceLang = localStorage.getItem("habesha_bingo_voice_lang") || "en";
    this.voices = [];
    this.bestVoice = null;
    this.initAudioContextOnUserGesture();
    this.initVoices();
  }

  initVoices() {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    const updateVoices = () => {
      try {
        this.voices = window.speechSynthesis.getVoices() || [];
        const enVoices = this.voices.filter(v => v.lang && v.lang.toLowerCase().startsWith("en"));
        this.bestVoice = enVoices.find(v => /google|natural|samantha|karen|daniel/i.test(v.name))
          || enVoices.find(v => /david|zira|george|hazel|susan/i.test(v.name))
          || enVoices[0]
          || this.voices[0]
          || null;
      } catch (_) {}
    };
    updateVoices();
    if (window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = updateVoices;
    }
  }

  initAudioContextOnUserGesture() {
    if (typeof window === "undefined") return;
    const unlock = () => {
      try {
        if (!this.audioCtx) {
          const AudioContextClass = window.AudioContext || window.webkitAudioContext;
          if (AudioContextClass) this.audioCtx = new AudioContextClass();
        }
        if (this.audioCtx && this.audioCtx.state === "suspended") {
          this.audioCtx.resume();
        }
        if (window.speechSynthesis && window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
      } catch (err) {
        console.warn("Audio unlock note:", err);
      }
    };
    ["click", "touchstart", "pointerdown", "keydown"].forEach(evt => {
      window.addEventListener(evt, unlock, { once: false, passive: true });
    });
  }

  _triggerChimeTones() {
    if (!this.audioCtx || this.audioCtx.state !== "running") return;
    const now = this.audioCtx.currentTime;

    // Tone 1: Acoustic Ball Drop "pop"
    const popOsc = this.audioCtx.createOscillator();
    const popGain = this.audioCtx.createGain();
    popOsc.type = "sine";
    popOsc.frequency.setValueAtTime(280, now);
    popOsc.frequency.exponentialRampToValueAtTime(100, now + 0.08);
    popGain.gain.setValueAtTime(0.3, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    popOsc.connect(popGain);
    popGain.connect(this.audioCtx.destination);
    popOsc.start(now);
    popOsc.stop(now + 0.09);

    // Tone 2 & 3: High crystal chime bells
    const playBellTone = (freq, startTime, duration, vol) => {
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, startTime);
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(vol, startTime + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(startTime);
      osc.stop(startTime + duration + 0.02);
    };

    playBellTone(659.25, now + 0.02, 0.32, 0.22); // E5
    playBellTone(880.00, now + 0.06, 0.42, 0.26); // A5
    playBellTone(1318.5, now + 0.10, 0.38, 0.18); // E6
  }

  playChime() {
    if (!this.soundEnabled) return;
    try {
      if (!this.audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) this.audioCtx = new AudioContextClass();
      }
      if (!this.audioCtx) return;
      if (this.audioCtx.state === "suspended") {
        this.audioCtx.resume().then(() => this._triggerChimeTones()).catch(() => {});
        return;
      }
      this._triggerChimeTones();
    } catch (e) {
      console.warn("Chime play error:", e);
    }
  }

  speakBall(letter, num) {
    if (!this.soundEnabled) return;
    if (typeof window === "undefined" || !window.speechSynthesis) return;

    try {
      if (this.speakDelayTimer) {
        clearTimeout(this.speakDelayTimer);
        this.speakDelayTimer = null;
      }
      const needsCancel = window.speechSynthesis.speaking || window.speechSynthesis.pending;
      if (needsCancel) {
        window.speechSynthesis.cancel();
      }
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }

      if (!this.voices || this.voices.length === 0) {
        this.voices = window.speechSynthesis.getVoices() || [];
      }

      // Check if Amharic voice is available when voiceLang is 'am'
      const amVoice = this.voices.find(v => v.lang && v.lang.toLowerCase().startsWith("am"));
      let textToSpeak = `${letter}, ${num}`;
      let useAmharic = this.voiceLang === "am" && amVoice && AMHARIC_NUMBERS[num];

      if (useAmharic) {
        const amL = AMHARIC_LETTERS[letter] || letter;
        textToSpeak = `${amL}, ${AMHARIC_NUMBERS[num]}`;
      }

      const utt = new SpeechSynthesisUtterance(textToSpeak);
      utt.rate = 0.92;
      utt.pitch = 1.05;
      utt.volume = 1.0;

      if (useAmharic && amVoice) {
        utt.voice = amVoice;
        utt.lang = amVoice.lang;
      } else if (this.bestVoice) {
        utt.voice = this.bestVoice;
        utt.lang = this.bestVoice.lang || "en-US";
      } else {
        utt.lang = "en-US";
      }

      // Retain strong reference until speech ends to prevent browser GC truncation
      this.currentUtterance = utt;
      utt.onend = () => {
        if (this.currentUtterance === utt) this.currentUtterance = null;
      };
      utt.onerror = () => {
        if (this.currentUtterance === utt) this.currentUtterance = null;
      };

      const doSpeak = () => {
        try {
          if (window.speechSynthesis.paused) window.speechSynthesis.resume();
          window.speechSynthesis.speak(utt);
        } catch (_) {}
      };

      if (needsCancel) {
        this.speakDelayTimer = setTimeout(doSpeak, 45);
      } else {
        doSpeak();
      }
    } catch (err) {
      console.warn("Speech synthesis announcement error:", err);
    }
  }

  announceBall(num, force = false) {
    const n = Number(num);
    if (!Number.isInteger(n) || n < 1 || n > 75) return;
    if (!force && this.lastCalledNumber === n) return;
    this.lastCalledNumber = n;

    const letter = getBingoLetter(n);

    // Visual ball bounce / pop animation
    const ballEl = document.getElementById("tgMainBall");
    if (ballEl) {
      ballEl.classList.remove("ball-pop-anim");
      void ballEl.offsetWidth; // trigger reflow
      ballEl.classList.add("ball-pop-anim");
      setTimeout(() => ballEl.classList.remove("ball-pop-anim"), 700);
    }

    // Play Bell Chime immediately
    this.playChime();

    // Call out number via Voice after brief chime onset
    if (this.announceSpeechTimer) clearTimeout(this.announceSpeechTimer);
    this.announceSpeechTimer = setTimeout(() => {
      this.speakBall(letter, n);
    }, 180);
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    localStorage.setItem("habesha_bingo_sound", this.soundEnabled ? "true" : "false");
    this.updateSoundButtonUI();

    if (this.soundEnabled) {
      this.playChime();
      toast("ድምጽ በርቷል — Caller Voice: ON 🔊");
      if (this.lastCalledNumber) {
        setTimeout(() => {
          this.announceBall(this.lastCalledNumber, true);
        }, 220);
      }
    } else {
      if (window.speechSynthesis) window.speechSynthesis.cancel();
      toast("ድምጽ ጠፍቷል — Caller Voice: Muted 🔇");
    }
  }

  updateSoundButtonUI() {
    const btns = document.querySelectorAll("#tgSoundBtn, .sound-btn, .vip-sound-btn");
    btns.forEach(btn => {
      if (!btn) return;
      btn.style.opacity = this.soundEnabled ? "1" : "0.38";
      btn.title = this.soundEnabled ? "ድምጽ ለማጥፋት ይጫኑ (Voice ON)" : "ድምጽ ለማብራት ይጫኑ (Voice MUTED)";
      btn.setAttribute("aria-label", this.soundEnabled ? "Mute Caller Voice" : "Unmute Caller Voice");
      if (this.soundEnabled) {
        btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path></svg>`;
        btn.classList.add("sound-active");
      } else {
        btn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="23" y1="9" x2="17" y2="15"></line><line x1="17" y1="9" x2="23" y2="15"></line></svg>`;
        btn.classList.remove("sound-active");
      }
    });
  }

  reset() {
    this.lastCalledNumber = null;
    this.currentUtterance = null;
    if (this.speakDelayTimer) { clearTimeout(this.speakDelayTimer); this.speakDelayTimer = null; }
    if (this.announceSpeechTimer) { clearTimeout(this.announceSpeechTimer); this.announceSpeechTimer = null; }
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }
}

const bingoAnnouncer = new BingoAnnouncer();
window.bingoAnnouncer = bingoAnnouncer;

// Deterministic Cartela Presets & Seeded Generator
const CARTELA_PRESETS = {
  468: {
    id: 468,
    b: [8, 15, 4, 5, 3],
    i: [18, 28, 17, 21, 23],
    n: [34, 40, "FREE", 42, 35],
    g: [54, 60, 55, 57, 51],
    o: [67, 68, 61, 72, 74]
  }
};

function getCartelaByNumber(cardId) {
  const idNum = Number(cardId);
  if (CARTELA_PRESETS[idNum]) {
    return CARTELA_PRESETS[idNum];
  }
  let seed = (idNum * 1664525 + 1013904223) >>> 0;
  function rnd() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >>> 0) / 0x7fffffff;
  }
  function pickCol(start, end, count) {
    const pool = [];
    for (let x = start; x <= end; x++) pool.push(x);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
  }
  const b = pickCol(1, 15, 5);
  const i = pickCol(16, 30, 5);
  const nPool = pickCol(31, 45, 4);
  const n = [nPool[0], nPool[1], "FREE", nPool[2], nPool[3]];
  const g = pickCol(46, 60, 5);
  const o = pickCol(61, 75, 5);
  return { id: idNum, b, i, n, g, o };
}

function renderSelectedCartelasPreview() {
  const drawer = $("tgSelectedCartelasDrawer");
  const list = $("tgSelectedCartelasList");
  if (!drawer || !list) return;

  if (selectedCardNumbers.size === 0) {
    drawer.hidden = true;
    list.innerHTML = "";
    return;
  }

  drawer.hidden = false;
  const cardsHtml = Array.from(selectedCardNumbers).map(cardId => {
    const c = getCartelaByNumber(cardId);
    let cellsHtml = "";
    for (let r = 0; r < 5; r++) {
      const rowVals = [
        c.b[r],
        c.i[r],
        r === 2 ? "F" : c.n[r],
        c.g[r],
        c.o[r]
      ];
      rowVals.forEach(val => {
        const isFree = val === "F";
        cellsHtml += `<div class="mini-cartela-cell ${isFree ? 'cell-free' : ''}">${val}</div>`;
      });
    }

    return `
      <div class="mini-cartela-card" data-card="${c.id}">
        <div class="mini-cartela-header">
          <span class="mini-cartela-brand">AB cartela</span>
          <span class="mini-cartela-badge">#${c.id}</span>
        </div>
        <div class="mini-cartela-cols">
          <span class="m-col-b">B</span>
          <span class="m-col-i">I</span>
          <span class="m-col-n">N</span>
          <span class="m-col-g">G</span>
          <span class="m-col-o">O</span>
        </div>
        <div class="mini-cartela-grid">
          ${cellsHtml}
        </div>
      </div>
    `;
  }).join("");

  list.innerHTML = cardsHtml;
}

function renderLiveSlotsGrid(calledSet) {
  const slotsContainer = $("tgSlotsGrid");
  if (!slotsContainer) return;

  if (!window.manualMarkedNumbers) window.manualMarkedNumbers = new Set();
  const isManualMode = $("tgModeManual")?.classList.contains("active");

  const currentCards = selectedCardNumbers.size > 0
    ? Array.from(selectedCardNumbers).slice(0, 4)
    : [];
  const cardsKey = currentCards.join(",");

  if (slotsContainer.dataset.renderedCards !== cardsKey || slotsContainer.children.length !== 4) {
    let html = "";
    for (let slotIdx = 0; slotIdx < 4; slotIdx++) {
      if (slotIdx < currentCards.length) {
        const cardId = currentCards[slotIdx];
        const c = getCartelaByNumber(cardId);
        let cellsHtml = "";

        for (let r = 0; r < 5; r++) {
          const cols = [
            { val: c.b[r], isCenter: false },
            { val: c.i[r], isCenter: false },
            { val: c.n[r], isCenter: r === 2 },
            { val: c.g[r], isCenter: false },
            { val: c.o[r], isCenter: false }
          ];

          cols.forEach(item => {
            if (item.isCenter) {
              cellsHtml += `
                <div class="slot-card-cell free-star-cell">
                  <span class="star-badge-green">★</span>
                </div>
              `;
            } else {
              const num = Number(item.val);
              const isCalled = (calledSet && calledSet.has(num)) || window.manualMarkedNumbers.has(num);
              if (isCalled) {
                cellsHtml += `
                  <div class="slot-card-cell called-cell" data-num="${num}">
                    <span class="called-ball-green">${num}</span>
                  </div>
                `;
              } else {
                cellsHtml += `
                  <div class="slot-card-cell" data-num="${num}">${num}</div>
                `;
              }
            }
          });
        }

        html += `
          <div class="slot-container active-card">
            <div class="slot-card-header">
              <span class="slot-card-title">AB cartela</span>
              <span class="slot-card-badge">#${c.id}</span>
            </div>
            <div class="slot-cols-header">
              <span class="col-b">B</span>
              <span class="col-i">I</span>
              <span class="col-n">N</span>
              <span class="col-g">G</span>
              <span class="col-o">O</span>
            </div>
            <div class="slot-card-grid">
              ${cellsHtml}
            </div>
          </div>
        `;
      } else {
        html += `
          <div class="slot-container empty-slot">
            <span>SLOT ${slotIdx + 1}</span>
          </div>
        `;
      }
    }

    slotsContainer.innerHTML = html;
    slotsContainer.dataset.renderedCards = cardsKey;

    if (!slotsContainer._manualClickBound) {
      slotsContainer._manualClickBound = true;
      slotsContainer.addEventListener("click", (e) => {
        const cell = e.target.closest(".slot-card-cell[data-num]");
        if (!cell) return;
        const num = Number(cell.dataset.num);
        if (!num) return;
        const liveCalledSet = new Set((liveRoundState.called || []).map(Number));
        if (liveCalledSet.has(num) || window.manualMarkedNumbers.has(num)) {
          window.manualMarkedNumbers.add(num);
        } else {
          window.manualMarkedNumbers.add(num);
        }
        if (!cell.classList.contains("called-cell")) {
          cell.classList.add("called-cell");
          cell.innerHTML = `<span class="called-ball-green">${num}</span>`;
        }
      });
    }
    return;
  }

  // Update called cells in-place without rebuilding DOM so marked balls stay darkened cleanly
  const cellNodes = slotsContainer.querySelectorAll(".slot-card-cell[data-num]");
  cellNodes.forEach(cell => {
    const num = Number(cell.dataset.num);
    const shouldMark = (calledSet && calledSet.has(num)) || window.manualMarkedNumbers.has(num);
    if (shouldMark) {
      if (!cell.classList.contains("called-cell")) {
        cell.classList.add("called-cell");
        cell.innerHTML = `<span class="called-ball-green">${num}</span>`;
      }
    } else if (!isManualMode && cell.classList.contains("called-cell")) {
      cell.classList.remove("called-cell");
      cell.textContent = String(num);
    }
  });
}

function checkCartelaBingo(card, calledSet) {
  if (!card || !calledSet) return false;
  // Card layout: 5 rows (0..4), 5 cols (b, i, n, g, o)
  // Center cell [2][2] is FREE
  const grid = [0, 1, 2, 3, 4].map(r => [
    calledSet.has(card.b[r]),
    calledSet.has(card.i[r]),
    r === 2 ? true : calledSet.has(card.n[r]),
    calledSet.has(card.g[r]),
    calledSet.has(card.o[r])
  ]);

  // Check 5 horizontal rows
  for (let r = 0; r < 5; r++) {
    if (grid[r].every(Boolean)) return true;
  }
  // Check 5 vertical columns
  for (let c = 0; c < 5; c++) {
    if ([0, 1, 2, 3, 4].every(r => grid[r][c])) return true;
  }
  // Check diagonal top-left to bottom-right
  if ([0, 1, 2, 3, 4].every(i => grid[i][i])) return true;
  // Check diagonal top-right to bottom-left
  if ([0, 1, 2, 3, 4].every(i => grid[i][4 - i])) return true;

  return false;
}

function syncHuluWebApp(overrideNum, overrideList) {
  const g = state.game;
  const roundEl = $("tgGameRound");
  const playersEl = $("tgLivePlayers");
  const prizeEl = $("tgPrizePool");
  const ballNumEl = $("tgBallNumber");
  const ballLetterEl = $("tgBallLetter");
  const trackerCount = $("tgTrackerCount");
  const chipsContainer = $("tgTrackerChips");
  const tableGrid = $("tgBingoTableGrid");
  const bingoBtn = $("tgBingoBtn");

  // Preserve active live WebApp round numbers so periodic refresh() or waiting socket updates never erase called balls
  const hasLiveOverride = (overrideList && overrideList.length > 0);
  const useLiveState = !hasLiveOverride && typeof liveRoundState !== "undefined" && liveRoundState.active && liveRoundState.called.length > 0;
  const roundNum = (useLiveState && liveRoundState.roundId) ? liveRoundState.roundId : (g?.id || (roundEl?.textContent?.replace(/\D/g, "") || "233990"));
  const pCount = getActivePlayerCount();
  const derashVal = pCount * 8;
  const prize = `${derashVal} ETB`;

  const calledList = (hasLiveOverride
    ? overrideList
    : (useLiveState
      ? liveRoundState.called
      : ((g?.called_numbers && g.called_numbers.length > 0)
        ? g.called_numbers
        : []))).map(Number).filter(n => !isNaN(n));
  const calledCount = calledList.length;
  const calledSet = new Set(calledList);

  const currentNum = Number(overrideNum || (useLiveState ? liveRoundState.currentNumber : g?.current_number) || (calledList.length > 0 ? calledList[calledList.length - 1] : 0)) || null;

  if (roundEl && !roundEl.textContent.includes("GAME ROUND") && !roundEl.textContent.includes("LIVE")) {
    roundEl.textContent = `GAME ROUND #${roundNum}`;
  }
  if (playersEl) playersEl.textContent = `LIVE - ${pCount} PLAYERS`;
  if (prizeEl) prizeEl.textContent = prize;

  const selPrizeEl = $("tgCardSelPrize");
  if (selPrizeEl) {
    selPrizeEl.textContent = prize;
  }

  if (currentNum && Number(currentNum) >= 1 && Number(currentNum) <= 75) {
    const currentLetter = getBingoLetter(currentNum);
    if (ballLetterEl) {
      ballLetterEl.textContent = currentLetter;
      ballLetterEl.className = `ball-letter c-${currentLetter.toLowerCase()}`;
    }
    if (ballNumEl) ballNumEl.textContent = currentNum;

    // Announce current called ball with voice & chime
    bingoAnnouncer.announceBall(currentNum);
  } else {
    if (ballLetterEl) {
      ballLetterEl.textContent = "—";
      ballLetterEl.className = "ball-letter";
    }
    if (ballNumEl) ballNumEl.textContent = "—";
  }

  if (trackerCount) {
    trackerCount.innerHTML = `<span class="yellow-dot">●</span> ${calledCount}/75`;
  }

  if (chipsContainer) {
    if (calledList.length === 0) {
      chipsContainer.innerHTML = "";
    } else {
      const recent = calledList.slice(-7).reverse();
      chipsContainer.innerHTML = recent.map(n => {
        const l = getBingoLetter(n);
        return `<span class="chip"><b class="c-${l.toLowerCase()}">${l}</b> ${n}</span>`;
      }).join("");
    }
  }

  if (tableGrid) {
    if (tableGrid.children.length !== 75) {
      let cellsHtml = "";
      for (let r = 0; r < 15; r++) {
        const bNum = r + 1;
        const iNum = r + 16;
        const nNum = r + 31;
        const gNum = r + 46;
        const oNum = r + 61;
        [bNum, iNum, nNum, gNum, oNum].forEach(num => {
          const isCalled = calledSet.has(num);
          cellsHtml += `<div class="bingo-cell ${isCalled ? 'called' : ''}" data-num="${num}">${num}</div>`;
        });
      }
      tableGrid.innerHTML = cellsHtml;
    } else {
      for (let idx = 0; idx < tableGrid.children.length; idx++) {
        const cellEl = tableGrid.children[idx];
        const num = Number(cellEl.dataset.num || cellEl.textContent.trim());
        cellEl.classList.toggle("called", calledSet.has(num));
      }
    }
  }

  // Render 4-Slots Live Grid
  renderLiveSlotsGrid(calledSet);

  if (bingoBtn) {
    bingoBtn.disabled = false;
    bingoBtn.classList.add("active");
  }
}

let selectedCardNumbers = new Set();
let cardCountdownInterval = null;
let cardCountdownSeconds = 60;
let liveGameInterval = null;
let derashAnimFrame = null;
const liveRoundState = {
  active: false,
  roundId: null,
  deck: [],
  called: [],
  currentNumber: null,
  targetLimit: 45
};

function createShuffledBingoDeck() {
  const nums = Array.from({ length: 75 }, (_, i) => i + 1);
  for (let i = nums.length - 1; i > 0; i--) {
    let j;
    if (typeof window !== "undefined" && window.crypto && window.crypto.getRandomValues) {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      j = arr[0] % (i + 1);
    } else {
      j = Math.floor(Math.random() * (i + 1));
    }
    [nums[i], nums[j]] = [nums[j], nums[i]];
  }
  return nums;
}

function animateDerashPrize(targetAmount) {
  const selPrizeEl = $("tgCardSelPrize");
  const livePrizeEl = $("tgPrizePool");
  if (!selPrizeEl && !livePrizeEl) return;

  const currentText = selPrizeEl?.textContent || "0";
  const startAmount = parseInt(currentText.replace(/[^\d]/g, ""), 10) || 0;

  if (derashAnimFrame) cancelAnimationFrame(derashAnimFrame);

  const duration = 250;
  const startTime = performance.now();

  const derashBox = document.querySelector(".derash-box");
  if (derashBox) {
    derashBox.classList.remove("derash-pulse");
    void derashBox.offsetWidth;
    derashBox.classList.add("derash-pulse");
  }

  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const ease = 1 - Math.pow(1 - progress, 2);
    const val = Math.round(startAmount + (targetAmount - startAmount) * ease);

    if (selPrizeEl) selPrizeEl.textContent = `${val} ETB`;
    if (livePrizeEl) livePrizeEl.textContent = `${val} ETB`;

    if (progress < 1) {
      derashAnimFrame = requestAnimationFrame(step);
    } else {
      if (selPrizeEl) selPrizeEl.textContent = `${targetAmount} ETB`;
      if (livePrizeEl) livePrizeEl.textContent = `${targetAmount} ETB`;
    }
  }
  derashAnimFrame = requestAnimationFrame(step);
}

function getActivePlayerCount() {
  const serverPlayers = Number(state.game?.players ?? 0);
  if (Number.isFinite(serverPlayers) && serverPlayers > 0) {
    return serverPlayers;
  }
  if ((typeof window.activeRoundCardCount === "number" && window.activeRoundCardCount > 0) ||
      (typeof liveRoundState !== "undefined" && liveRoundState.active && selectedCardNumbers.size > 0)) {
    return 1;
  }
  return 0;
}

function updateDerashPrize() {
  const pCount = getActivePlayerCount();
  const totalDerash = pCount * 8;
  animateDerashPrize(totalDerash);
  const playersEl = $("tgLivePlayers");
  if (playersEl) playersEl.textContent = `LIVE - ${pCount} PLAYERS`;
}

function getPlayerMainBalance() {
  if (state.wallet) {
    if (typeof state.wallet.main_balance !== "undefined" && state.wallet.main_balance !== null) {
      const num = Number(state.wallet.main_balance);
      return isNaN(num) ? 0 : num;
    }
    if (typeof state.wallet.balance !== "undefined" && state.wallet.balance !== null) {
      const num = Number(state.wallet.balance);
      return isNaN(num) ? 0 : num;
    }
  }
  const tgEl = $("tgMainBalance");
  if (tgEl && tgEl.textContent) {
    const parsed = parseFloat(tgEl.textContent.replace(/[^\d.]/g, ""));
    if (!isNaN(parsed)) return parsed;
  }
  const mainEl = $("mainBalance");
  if (mainEl && mainEl.textContent) {
    const parsed = parseFloat(mainEl.textContent.replace(/[^\d.]/g, ""));
    if (!isNaN(parsed)) return parsed;
  }
  return 0;
}

const ROUND_COUNTDOWN_DURATION = 60; // 60 seconds

function getOrCreateRoundEndTime() {
  const now = Date.now();
  let end = parseInt(localStorage.getItem("habesha_bingo_round_end") || "0", 10);
  if (!end || end <= now || (end - now) > (ROUND_COUNTDOWN_DURATION + 5) * 1000) {
    end = now + ROUND_COUNTDOWN_DURATION * 1000;
    localStorage.setItem("habesha_bingo_round_end", String(end));
  }
  return end;
}

function resetRoundEndTime() {
  const end = Date.now() + ROUND_COUNTDOWN_DURATION * 1000;
  localStorage.setItem("habesha_bingo_round_end", String(end));
  return end;
}

function updateCountdownDisplay() {
  const digitsEl = $("tgCardCountdown");
  const now = Date.now();
  let end = parseInt(localStorage.getItem("habesha_bingo_round_end") || "0", 10);
  if (!end || (end - now) > (ROUND_COUNTDOWN_DURATION + 5) * 1000) {
    end = getOrCreateRoundEndTime();
  }
  const remaining = Math.max(0, Math.ceil((end - now) / 1000));
  const min = Math.floor(remaining / 60);
  const sec = remaining % 60;
  const timeStr = `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  if (digitsEl) digitsEl.textContent = timeStr;
  return remaining;
}

function startCardCountdown() {
  updateCountdownDisplay();

  if (cardCountdownInterval) clearInterval(cardCountdownInterval);

  cardCountdownInterval = setInterval(() => {
    const rem = updateCountdownDisplay();
    if (rem <= 0) {
      resetRoundEndTime();
      const cardView = $("huluCardSelectionView");
      if (cardView && !cardView.hidden) {
        const currentBal = getPlayerPlayBalance();
        const totalCost = selectedCardNumbers.size * 8;
        if (selectedCardNumbers.size > 0 && currentBal >= totalCost) {
          // Keep deposited birr intact in main balance (wana hisab)
          // Deduct 8 ETB per card in play balance (mechawecha hisab)
          const count = selectedCardNumbers.size;
          window.activeRoundCardCount = count;
          window.activeRoundPaid = false;
          updatePlayBalanceDisplay();
          if (authStorage.getItem("hulu_token")) {
            api("/join", {
              method: "POST",
              body: JSON.stringify({
                cardCount: count,
                cartelaIds: Array.from(selectedCardNumbers)
              })
            }).then(res => {
              if (res && res.ok && res.wallet) {
                window.activeRoundPaid = true;
                updateAllBalanceDisplays(res.wallet.main_balance, res.wallet.play_balance, res.wallet.vip_balance);
              }
            }).catch(() => {});
          }
          switchToLiveGameView();
        } else {
          // If no cards were purchased or balance is insufficient, allow spectating live game smoothly
          selectedCardNumbers.clear();
          window.activeRoundCardCount = 0;
          updatePlayBalanceDisplay();
          switchToLiveGameView();
        }
      }
    }
  }, 1000);
}

function showInsufficientBalanceModal(currentBal, requiredCost, isVip = false) {
  let modal = $("insufficientBalanceModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.className = "insufficient-balance-modal";
    modal.id = "insufficientBalanceModal";
    modal.innerHTML = `
      <div class="insufficient-balance-card">
        <div class="ib-icon-wrap">
          <span class="ib-warning-icon">⚠️</span>
        </div>
        <h3 class="ib-title">Insufficient Balance</h3>
        <div class="ib-subtitle">ቀሪ ሂሳብዎ በቂ አይደለም!</div>
        <p class="ib-desc" id="ibDesc">ካርቴላ ለመምረጥ እባክዎ መጀመሪያ ዲፖዚት ያድርጉ። እያንዳንዱ ካርቴላ 8 ETB ነው።</p>
        <div class="ib-balance-row">
          <span>የእርስዎ ቀሪ ሂሳብ:</span>
          <b class="ib-curr-bal" id="ibCurrentBalance">0.00 ETB</b>
        </div>
        <div class="ib-actions">
          <button type="button" class="btn-ib-deposit" id="btnIbDepositNow">
            📥 አሁኑኑ ዲፖዚት ያድርጉ (Deposit Now)
          </button>
          <button type="button" class="btn-ib-watch" id="btnIbWatchGame">
            👀 ጨዋታውን ተመልከት (Watch Game)
          </button>
          <button type="button" class="btn-ib-close" id="btnIbClose">
            ተመለስ (Close)
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
  } else if (modal.parentElement !== document.body) {
    document.body.appendChild(modal);
  }

  const balEl = $("ibCurrentBalance");
  if (balEl) balEl.textContent = `${Number(currentBal || 0).toFixed(2)} ETB`;

  // Always force unselect any visual card selection when insufficient balance occurs
  selectedCardNumbers.clear();
  document.querySelectorAll(".card-cell.selected").forEach(c => c.classList.remove("selected"));
  if ($("tgTotalBetAmount")) $("tgTotalBetAmount").textContent = "0 ETB";
  if ($("tgSelectedCount")) $("tgSelectedCount").textContent = "0";
  updatePlayBalanceDisplay();

  const descEl = $("ibDesc") || modal.querySelector(".ib-desc");
  if (descEl) {
    if (isVip) {
      descEl.textContent = `VIP ካርቴላ ለመምረጥ እባክዎ መጀመሪያ VIP ዲፖዚት ያድርጉ። እያንዳንዱ VIP ካርቴላ 50 ETB ነው። (የሚያስፈልገው: ${Number(requiredCost || 50).toFixed(2)} ETB)`;
    } else {
      descEl.textContent = `ካርቴላ ለመምረጥ እባክዎ መጀመሪያ ዲፖዚት ያድርጉ። እያንዳንዱ ካርቴላ 8 ETB ነው። (የሚያስፈልገው: ${Number(requiredCost || 8).toFixed(2)} ETB)`;
    }
  }

  modal.removeAttribute("hidden");
  modal.hidden = false;
  modal.style.setProperty("display", "flex", "important");
  modal.style.setProperty("z-index", "2147483647", "important");

  const depositBtn = $("btnIbDepositNow") || modal.querySelector("#btnIbDepositNow");
  if (depositBtn) {
    depositBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideInsufficientBalanceModal();
      if (typeof openTelegramModal === "function") {
        openTelegramModal(isVip ? "vipModal" : "depositModal");
      } else if (typeof openDepositTypeKeyboard === "function") {
        openDepositTypeKeyboard();
      } else if ($("depositModal")) {
        $("depositModal").hidden = false;
      }
    };
  }

  const watchBtn = $("btnIbWatchGame") || modal.querySelector("#btnIbWatchGame");
  if (watchBtn) {
    watchBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideInsufficientBalanceModal();
      // Clear unpurchased selection so player can spectate cleanly
      selectedCardNumbers.clear();
      document.querySelectorAll(".card-cell.selected").forEach(c => c.classList.remove("selected"));
      window.activeRoundCardCount = 0;
      updatePlayBalanceDisplay();
      if (typeof updateCardSelectionTotals === "function") updateCardSelectionTotals();
      switchToLiveGameView();
    };
  }

  const closeBtn = $("btnIbClose") || modal.querySelector("#btnIbClose");
  if (closeBtn) {
    closeBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideInsufficientBalanceModal();
    };
  }

  modal.onclick = (e) => {
    if (e.target === modal) {
      hideInsufficientBalanceModal();
    }
  };

  try {
    if (typeof bingoAnnouncer !== "undefined" && bingoAnnouncer && bingoAnnouncer.playChime) {
      bingoAnnouncer.playChime();
    }
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate([100, 50, 100]);
    }
  } catch (_) {}

  toast("❌ Insufficient Balance! እባክዎ መጀመሪያ ዲፖዚት ያድርጉ", true);
}

function hideInsufficientBalanceModal() {
  const modal = $("insufficientBalanceModal");
  if (modal) {
    modal.setAttribute("hidden", "");
    modal.hidden = true;
    modal.style.setProperty("display", "none", "important");
  }
}
window.showInsufficientBalanceModal = showInsufficientBalanceModal;
window.hideInsufficientBalanceModal = hideInsufficientBalanceModal;

function handleCartelaSelection(cell, cardNum) {
  if (!cardNum || isNaN(cardNum)) return;

  // If already selected, clicking it will deselect
  if (selectedCardNumbers.has(cardNum)) {
    selectedCardNumbers.delete(cardNum);
    if (cell) cell.classList.remove("selected");
    document.querySelectorAll(`.card-cell[data-card="${cardNum}"]`).forEach(c => c.classList.remove("selected"));
    updatePlayBalanceDisplay();
    updateCardSelectionTotals();
    return;
  }

  // STRICT ZERO DEPOSIT / INSUFFICIENT BALANCE GUARD: Check deposited play balance (መጫወቻ ሂሳብ)
  const currentBal = Math.max(0, Number(getPlayerPlayBalance()) || 0);
  const requiredCost = (selectedCardNumbers.size + 1) * 8;
  if (currentBal < 8 || currentBal < requiredCost) {
    if (cell) cell.classList.remove("selected");
    document.querySelectorAll(`.card-cell[data-card="${cardNum}"]`).forEach(c => c.classList.remove("selected"));
    selectedCardNumbers.delete(cardNum);
    updateCardSelectionTotals();
    showInsufficientBalanceModal(currentBal, Math.max(8, requiredCost), false);
    return;
  }

  if (selectedCardNumbers.size >= 4) {
    toast("እስከ 4 ካርቴላ ብቻ መምረጥ ይችላሉ (Max 4 cards)", true);
    return;
  }

  selectedCardNumbers.add(cardNum);
  if (cell) cell.classList.add("selected");
  document.querySelectorAll(`.card-cell[data-card="${cardNum}"]`).forEach(c => c.classList.add("selected"));
  updatePlayBalanceDisplay();
  updateCardSelectionTotals();
}

function renderCardSelectionGrid() {
  const grid = $("tgCardPickGrid");
  if (!grid) return;
  const currentBal = Math.max(0, Number(getPlayerPlayBalance()) || 0);
  if (currentBal < 8) {
    selectedCardNumbers.clear();
  }
  let html = "";
  for (let i = 1; i <= 600; i++) {
    const isSelected = selectedCardNumbers.has(i);
    const classes = `card-cell available ${isSelected ? 'selected' : ''}`;
    html += `<div class="${classes}" data-card="${i}">${i}</div>`;
  }
  grid.innerHTML = html;

  grid.onclick = (e) => {
    const cell = e.target.closest(".card-cell");
    if (!cell) return;
    cell._handledAt = Date.now();
    const cardNum = Number(cell.dataset.card || cell.textContent.trim());
    const bal = Math.max(0, Number(getPlayerPlayBalance()) || 0);
    if (!selectedCardNumbers.has(cardNum) && (bal < 8 || bal < (selectedCardNumbers.size + 1) * 8)) {
      if (cell) cell.classList.remove("selected");
      document.querySelectorAll(`.card-cell[data-card="${cardNum}"]`).forEach(c => c.classList.remove("selected"));
      selectedCardNumbers.delete(cardNum);
      updateCardSelectionTotals();
      showInsufficientBalanceModal(bal, Math.max(8, (selectedCardNumbers.size + 1) * 8), false);
      return;
    }
    handleCartelaSelection(cell, cardNum);
  };

  updateCardSelectionTotals();
}

function updateCardSelectionTotals() {
  const currentBal = Math.max(0, Number(getPlayerPlayBalance()) || 0);
  if (currentBal < 8 && selectedCardNumbers.size > 0) {
    selectedCardNumbers.clear();
    document.querySelectorAll(".card-cell.selected").forEach(c => c.classList.remove("selected"));
  }
  const count = selectedCardNumbers.size;
  const countEl = $("tgSelectedCount");
  const betEl = $("tgTotalBetAmount");
  if (countEl) countEl.textContent = count;
  if (betEl) betEl.textContent = `${count * 8} ETB`;
  updatePlayBalanceDisplay();
  updateDerashPrize();
  renderSelectedCartelasPreview();
}

function switchToCardSelectionView() {
  hideInsufficientBalanceModal();
  window.activeRoundPaid = false;
  if (typeof liveRoundState !== "undefined") {
    liveRoundState.active = false;
    liveRoundState.called = [];
    liveRoundState.deck = [];
    liveRoundState.currentNumber = null;
  }
  if (typeof winnersAutoRestartTimeout !== "undefined" && winnersAutoRestartTimeout) {
    clearTimeout(winnersAutoRestartTimeout);
    winnersAutoRestartTimeout = null;
  }
  if (typeof liveGameTransitionTimeout !== "undefined" && liveGameTransitionTimeout) {
    clearTimeout(liveGameTransitionTimeout);
    liveGameTransitionTimeout = null;
  }
  if (liveGameInterval) {
    clearInterval(liveGameInterval);
    liveGameInterval = null;
  }
  if ($("huluWaitingView")) $("huluWaitingView").hidden = true;
  if ($("huluCardSelectionView")) $("huluCardSelectionView").hidden = false;
  if ($("huluLiveGameView")) $("huluLiveGameView").hidden = true;
  if ($("huluWinnersCelebrationView")) $("huluWinnersCelebrationView").hidden = true;
  if ($("huluGrandWinnerView")) $("huluGrandWinnerView").hidden = true;
  if ($("huluVipRoomView")) $("huluVipRoomView").hidden = true;
  document.querySelectorAll(".hulu-bottom-bar").forEach(el => el.hidden = false);
  if ($("tgTotalBetBtn")) $("tgTotalBetBtn").hidden = false;
  if ($("tgBingoBtn")) $("tgBingoBtn").hidden = true;
  tgNavItems.forEach(id => $(id)?.classList.remove("active"));
  $("tgNavHome")?.classList.add("active");
  
  if (state.wallet) {
    updateAllBalanceDisplays(state.wallet.main_balance, state.wallet.play_balance, state.wallet.vip_balance);
  }
  if (authStorage.getItem("hulu_token")) {
    refresh().catch(() => {});
  }
  
  updateCardSelectionTotals();
  renderCardSelectionGrid();
  startCardCountdown();
}

let liveGameTransitionTimeout = null;

function switchToLiveGameView() {
  hideInsufficientBalanceModal();
  if (typeof winnersAutoRestartTimeout !== "undefined" && winnersAutoRestartTimeout) {
    clearTimeout(winnersAutoRestartTimeout);
    winnersAutoRestartTimeout = null;
  }
  if (liveGameTransitionTimeout) {
    clearTimeout(liveGameTransitionTimeout);
    liveGameTransitionTimeout = null;
  }
  if (cardCountdownInterval) {
    clearInterval(cardCountdownInterval);
    cardCountdownInterval = null;
  }

  if ($("huluCardSelectionView")) $("huluCardSelectionView").hidden = true;
  if ($("huluLiveGameView")) $("huluLiveGameView").hidden = false;
  if ($("huluWinnersCelebrationView")) $("huluWinnersCelebrationView").hidden = true;
  if ($("huluGrandWinnerView")) $("huluGrandWinnerView").hidden = true;
  if ($("huluVipRoomView")) $("huluVipRoomView").hidden = true;
  document.querySelectorAll(".hulu-bottom-bar").forEach(el => el.hidden = false);
  if ($("tgTotalBetBtn")) $("tgTotalBetBtn").hidden = true;
  if ($("tgBingoBtn")) $("tgBingoBtn").hidden = false;
  tgNavItems.forEach(id => $(id)?.classList.remove("active"));
  $("tgNavBoard")?.classList.add("active");

  // 1. Immediately show the "ጨዋታው በመካሄድ ላይ ነው..." waiting screen
  const waitingView = $("huluWaitingView");
  const slotsGrid = $("tgSlotsGrid");
  const roundEl = $("tgGameRound");

  if (waitingView) {
    waitingView.hidden = false;
  }
  if (slotsGrid) {
    slotsGrid.style.display = "none";
  }
  if (roundEl) {
    roundEl.textContent = "ጨዋታው በመካሄድ ላይ ነው (LIVE)";
  }
  toast("ጨዋታው በመካሄድ ላይ ነው...");

  // 2. After 2.2 seconds, reveal cartelas board and actively start calling balls randomly from 1 to 75
  if (window.manualMarkedNumbers) window.manualMarkedNumbers.clear();
  else window.manualMarkedNumbers = new Set();
  if ($("tgSlotsGrid")) $("tgSlotsGrid").dataset.renderedCards = "";
  liveRoundState.active = true;
  liveRoundState.called = [];
  liveRoundState.currentNumber = null;
  liveRoundState.deck = createShuffledBingoDeck();

  liveGameTransitionTimeout = setTimeout(() => {
    if (waitingView) {
      waitingView.hidden = true;
    }
    if (slotsGrid) {
      slotsGrid.style.display = "grid";
    }
    const currentRoundNum = Math.floor(233000 + Math.random() * 2000);
    liveRoundState.roundId = currentRoundNum;
    if (roundEl) {
      roundEl.textContent = `GAME ROUND #${currentRoundNum}`;
    }

    if (liveGameInterval) clearInterval(liveGameInterval);

    // Pick the first ball randomly from shuffled 1..75 deck
    const firstNum = liveRoundState.deck.pop();
    const liveCalled = firstNum ? [firstNum] : [];
    liveRoundState.called = liveCalled;
    liveRoundState.currentNumber = firstNum || null;

    bingoAnnouncer.reset();
    syncHuluWebApp(firstNum, liveCalled);

    // Realistic target calls for opponent to win if player does not hit Bingo first (36 - 54 calls)
    const targetCallLimit = 36 + Math.floor(Math.random() * 18);
    liveRoundState.targetLimit = targetCallLimit;

    liveGameInterval = setInterval(() => {
      if (!liveRoundState.active) {
        clearInterval(liveGameInterval);
        liveGameInterval = null;
        return;
      }
      if (liveRoundState.deck.length === 0) {
        clearInterval(liveGameInterval);
        liveGameInterval = null;
        setTimeout(() => switchToWinnersView(false), 1500);
        return;
      }
      const nextNum = liveRoundState.deck.pop();

      if (nextNum && !liveCalled.includes(nextNum)) {
        liveCalled.push(nextNum);
      }
      liveRoundState.called = liveCalled;
      liveRoundState.currentNumber = nextNum;
      if (state.game) {
        state.game.current_number = nextNum;
        state.game.called_numbers = liveCalled;
      }
      syncHuluWebApp(nextNum, liveCalled);

      // Check if any of player's selected cards have achieved BINGO
      const calledSet = new Set(liveCalled);
      const playerWon = Array.from(selectedCardNumbers).some(cardId => {
        const card = getCartelaByNumber(cardId);
        return checkCartelaBingo(card, calledSet);
      });

      const isAutoMode = $("tgModeAuto")?.classList.contains("active");

      if (playerWon) {
        if (isAutoMode) {
          clearInterval(liveGameInterval);
          liveGameInterval = null;
          toast("🎉 BINGO! እንኳን ደስ አለዎት አሸንፈዋል!");
          setTimeout(() => switchToWinnersView(true), 1500);
          return;
        } else {
          const bingoBtn = $("tgBingoBtn");
          if (bingoBtn) {
            bingoBtn.disabled = false;
            bingoBtn.classList.add("active", "pulse-gold");
          }
        }
      }

      if (liveCalled.length >= targetCallLimit) {
        clearInterval(liveGameInterval);
        liveGameInterval = null;
        setTimeout(() => switchToWinnersView(false), 1500);
      }
    }, 3500);
  }, 2200);
}

function renderWinnersConfetti() {
  const container = $("tgWinnersConfetti");
  if (!container) return;
  container.innerHTML = "";
  const colors = ["#10b981", "#ef4444", "#ec4899", "#f59e0b", "#06b6d4", "#ffffff", "#eab308"];
  for (let i = 0; i < 35; i++) {
    const piece = document.createElement("div");
    piece.className = "confetti-piece";
    const color = colors[Math.floor(Math.random() * colors.length)];
    const left = Math.random() * 100;
    const duration = 2.2 + Math.random() * 2.2;
    const delay = Math.random() * 2.5;
    const size = 6 + Math.random() * 8;
    piece.style.cssText = `
      left: ${left}%;
      background-color: ${color};
      width: ${size}px;
      height: ${size * 1.4}px;
      animation-duration: ${duration}s;
      animation-delay: -${delay}s;
      transform: rotate(${Math.random() * 360}deg);
    `;
    container.appendChild(piece);
  }
}

let winnersAutoRestartTimeout = null;

function switchToWinnersView(isPlayerWinner = false) {
  if (typeof liveRoundState !== "undefined") {
    liveRoundState.active = false;
  }
  if (liveGameInterval) {
    clearInterval(liveGameInterval);
    liveGameInterval = null;
  }
  if (typeof liveGameTransitionTimeout !== "undefined" && liveGameTransitionTimeout) {
    clearTimeout(liveGameTransitionTimeout);
    liveGameTransitionTimeout = null;
  }
  if (winnersAutoRestartTimeout) {
    clearTimeout(winnersAutoRestartTimeout);
    winnersAutoRestartTimeout = null;
  }
  if ($("huluCardSelectionView")) $("huluCardSelectionView").hidden = true;
  if ($("huluLiveGameView")) $("huluLiveGameView").hidden = true;
  if ($("huluWinnersCelebrationView")) $("huluWinnersCelebrationView").hidden = false;
  if ($("huluGrandWinnerView")) $("huluGrandWinnerView").hidden = true;
  if ($("tgTotalBetBtn")) $("tgTotalBetBtn").hidden = true;
  if ($("tgBingoBtn")) $("tgBingoBtn").hidden = true;
  tgNavItems.forEach(id => $(id)?.classList.remove("active"));
  $("tgNavRank")?.classList.add("active");

  const pCount = getActivePlayerCount();
  const totalPrize = pCount * 8;
  const badgeEl = $("tgWinnersBadgeCount");
  const headingEl = $("tgWinnersHeading");
  const totalEl = $("tgWinnersTotal");
  const shareEl = $("tgWinnersShare");
  if (badgeEl) badgeEl.textContent = "1 WINNER";
  if (headingEl) headingEl.textContent = isPlayerWinner ? "እንኳን ደስ አለዎት! እርስዎ አሸንፈዋል! 🎉" : "የደራሽ ሽልማት አሸናፊ!";
  if (totalEl) totalEl.textContent = "1";
  if (shareEl) shareEl.textContent = `${totalPrize} ETB`;

  // Never artificially inflate main_balance on the client; keep main_balance synced with server DB
  if (authStorage.getItem("hulu_token")) {
    refresh().catch(() => {});
  }

  renderWinnersConfetti();
  toast(isPlayerWinner ? `🏆 BINGO! ${totalPrize} ETB አሸንፈዋል!` : "🎉 የደራሽ ሽልማት ተካፋዮች!");

  // Restart to card selection view after 5 seconds
  winnersAutoRestartTimeout = setTimeout(() => {
    selectedCardNumbers.clear();
    window.activeRoundCardCount = 0;
    updatePlayBalanceDisplay();
    resetRoundEndTime();
    switchToCardSelectionView();
  }, 5000);
}

function switchToGrandWinnerView() {
  if (typeof liveRoundState !== "undefined") {
    liveRoundState.active = false;
  }
  if (winnersAutoRestartTimeout) {
    clearTimeout(winnersAutoRestartTimeout);
    winnersAutoRestartTimeout = null;
  }
  if (typeof liveGameTransitionTimeout !== "undefined" && liveGameTransitionTimeout) {
    clearTimeout(liveGameTransitionTimeout);
    liveGameTransitionTimeout = null;
  }
  if ($("huluCardSelectionView")) $("huluCardSelectionView").hidden = true;
  if ($("huluLiveGameView")) $("huluLiveGameView").hidden = true;
  if ($("huluWinnersCelebrationView")) $("huluWinnersCelebrationView").hidden = true;
  if ($("huluGrandWinnerView")) $("huluGrandWinnerView").hidden = false;
  if ($("tgTotalBetBtn")) $("tgTotalBetBtn").hidden = true;
  if ($("tgBingoBtn")) $("tgBingoBtn").hidden = true;
  tgNavItems.forEach(id => $(id)?.classList.remove("active"));
  $("tgNavRank")?.classList.add("active");

  winnersAutoRestartTimeout = setTimeout(() => {
    selectedCardNumbers.clear();
    window.activeRoundCardCount = 0;
    updatePlayBalanceDisplay();
    resetRoundEndTime();
    switchToCardSelectionView();
  }, 5000);
}

if($("finalPlayBtn")) {
  $("finalPlayBtn").addEventListener("click", () => {
    if ($("telegramChatState")) $("telegramChatState").hidden = true;
    const modal = $("huluBingoWebAppModal");
    if (modal) {
      modal.hidden = false;
      switchToCardSelectionView();
    }
  });
}

if($("tgBingoBtn")) {
  $("tgBingoBtn").addEventListener("click", () => {
    switchToWinnersView();
  });
}

// Clicking winner cards in 3 Winners view opens Grand Winner ticket view
document.querySelectorAll(".winner-row-card").forEach(card => {
  card.style.cursor = "pointer";
  card.addEventListener("click", () => {
    switchToGrandWinnerView();
  });
});

if($("tgTotalBetBtn")) {
  $("tgTotalBetBtn").addEventListener("click", async () => {
    const currentBal = getPlayerPlayBalance();
    if (selectedCardNumbers.size === 0) {
      toast("እባክዎ መጀመሪያ ካርቴላ ይምረጡ!");
      return;
    }
    const count = selectedCardNumbers.size;
    const totalBet = count * 8;
    if (currentBal < totalBet || currentBal < 8) {
      showInsufficientBalanceModal(currentBal, totalBet, false);
      return;
    }

    // Keep deposited birr intact in main balance (ዋና ሂሳብ)
    // Deduct 8 ETB per card in play balance (መጫወቻ ሂሳብ)
    window.activeRoundCardCount = count;
    window.activeRoundPaid = false;
    updatePlayBalanceDisplay();

    // Sync with backend if authenticated
    try {
      if (authStorage.getItem("hulu_token")) {
        api("/join", {
          method: "POST",
          body: JSON.stringify({
            cardCount: count,
            cartelaIds: Array.from(selectedCardNumbers)
          })
        }).then(res => {
          if (res && res.ok && res.wallet) {
            window.activeRoundPaid = true;
            updateAllBalanceDisplays(res.wallet.main_balance, res.wallet.play_balance, res.wallet.vip_balance);
          }
        }).catch(() => {});
      }
    } catch (err) {
      console.warn("Join sync note:", err);
    }

    toast(`🎉 ${count} ካርቴላዎች ተመርጠዋል! (ድምር: ${totalBet} ETB)`);
    switchToLiveGameView();
  });
}

if($("tgLangPillBtn")) {
  $("tgLangPillBtn").addEventListener("click", () => {
    const am = document.querySelector(".lang-am");
    const en = document.querySelector(".lang-en");
    if (am && en) {
      const isAm = am.classList.contains("active");
      am.classList.toggle("active", !isAm);
      en.classList.toggle("active", isAm);
    }
  });
}

if($("tgAppCloseBtn")) {
  $("tgAppCloseBtn").addEventListener("click", () => {
    closeAllTelegramModals();
  });
}

if($("tgAppBackBtn")) {
  $("tgAppBackBtn").addEventListener("click", () => {
    closeAllTelegramModals();
  });
}

if($("tgNavHome")) {
  $("tgNavHome").addEventListener("click", () => {
    closeAllTelegramModals();
  });
}

if($("tgTrackBtn")) {
  $("tgTrackBtn").addEventListener("click", () => {
    const table = $("huluBingoTableView");
    const chevron = $("tgTrackChevron");
    if (table) {
      table.hidden = !table.hidden;
      if (chevron) {
        chevron.classList.toggle("open", !table.hidden);
      }
    }
  });
}

if($("tgModeAuto") && $("tgModeManual")) {
  $("tgModeAuto").addEventListener("click", () => {
    $("tgModeAuto").classList.add("active");
    $("tgModeManual").classList.remove("active");
  });
  $("tgModeManual").addEventListener("click", () => {
    $("tgModeManual").classList.add("active");
    $("tgModeAuto").classList.remove("active");
  });
}

// Caller Sound & Voice Controls
document.querySelectorAll("#tgSoundBtn, .sound-btn, .vip-sound-btn").forEach(btn => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    bingoAnnouncer.toggleSound();
  });
});
bingoAnnouncer.updateSoundButtonUI();

// Click Big Ball to replay voice announcement
const mainBallEl = $("tgMainBall");
if (mainBallEl) {
  mainBallEl.title = "ቁጥሩን በድምጽ ለመስማት ይጫኑ (Click to replay caller voice)";
  mainBallEl.addEventListener("click", () => {
    const curNum = $("tgBallNumber")?.textContent;
    if (curNum && Number(curNum) >= 1 && Number(curNum) <= 75) {
      bingoAnnouncer.announceBall(Number(curNum), true);
    }
  });
}

// Voice Language Switcher (EN / አማርኛ)
document.querySelectorAll(".vip-lang-pill .lang-opt").forEach(opt => {
  opt.addEventListener("click", () => {
    document.querySelectorAll(".vip-lang-pill .lang-opt").forEach(o => o.classList.remove("active"));
    opt.classList.add("active");
    const isAm = opt.textContent.includes("አማ");
    bingoAnnouncer.voiceLang = isAm ? "am" : "en";
    localStorage.setItem("habesha_bingo_voice_lang", bingoAnnouncer.voiceLang);
    toast(isAm ? "የድምጽ ቋንቋ፡ አማርኛ ተመርጧል" : "Caller Voice: English selected");
    const curNum = $("tgBallNumber")?.textContent;
    if (curNum && Number(curNum) >= 1 && Number(curNum) <= 75) {
      bingoAnnouncer.announceBall(Number(curNum), true);
    }
  });
});

const tgNavItems = ["tgNavHome", "tgNavRank", "tgNavProfile", "tgNavBoard"];
tgNavItems.forEach(id => {
  const btn = $(id);
  if (btn) {
    btn.addEventListener("click", () => {
      if (id === "tgNavHome") {
        switchToCardSelectionView();
      } else if (id === "tgNavBoard") {
        if (typeof liveRoundState !== "undefined" && liveRoundState.active) {
          if ($("huluCardSelectionView")) $("huluCardSelectionView").hidden = true;
          if ($("huluLiveGameView")) $("huluLiveGameView").hidden = false;
          if ($("huluWinnersCelebrationView")) $("huluWinnersCelebrationView").hidden = true;
          if ($("huluGrandWinnerView")) $("huluGrandWinnerView").hidden = true;
          if ($("huluVipRoomView")) $("huluVipRoomView").hidden = true;
          if ($("tgTotalBetBtn")) $("tgTotalBetBtn").hidden = true;
          if ($("tgBingoBtn")) $("tgBingoBtn").hidden = false;
          tgNavItems.forEach(nid => $(nid)?.classList.remove("active"));
          $("tgNavBoard")?.classList.add("active");
        } else {
          switchToLiveGameView();
        }
      } else if (id === "tgNavRank") {
        switchToWinnersView();
      } else if (id === "tgNavProfile") {
        if ($("huluBingoWebAppModal")) $("huluBingoWebAppModal").hidden = true;
        document.querySelector("#wallet")?.scrollIntoView({ behavior: "smooth" });
      }
    });
  }
});

window.joinRoom = async function(id) {
  try {
    await api("/join", { method: "POST", body: JSON.stringify({ gameId: id }) });
    toast("You joined the room");
    $("roomsModal").hidden = true;
    await refresh();
  } catch(e) { toast(e.message, true); }
};

const handleSupportClick = () => {
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = true;
  if ($("telegramChatState")) $("telegramChatState").hidden = true;
  if ($("telegramVipChatState")) $("telegramVipChatState").hidden = true;
  if ($("telegramDepositChatState")) $("telegramDepositChatState").hidden = true;
  if ($("menuToggleBtn")) $("menuToggleBtn").innerHTML = "✕ Menu";
  
  if ($("telegramSupportChatState")) {
    $("telegramSupportChatState").hidden = false;
  } else {
    $("supportModal").hidden = false;
    showSupportTab("new");
  }
};
if($("menuSupportBtnText")) $("menuSupportBtnText").addEventListener("click", handleSupportClick);
if($("menuSupportBtnGrid")) $("menuSupportBtnGrid").addEventListener("click", handleSupportClick);
if($("menuBtnSupport")) $("menuBtnSupport").addEventListener("click", handleSupportClick);

if ($("chatSupportForm")) {
  $("chatSupportForm").addEventListener("submit", async e => {
    e.preventDefault();
    const input = $("chatSupportMsgInput");
    const txt = input?.value?.trim();
    if (!txt) return;
    try {
      if (authStorage.getItem("hulu_token")) {
        await api("/support", { method: "POST", body: JSON.stringify({ subject: "የእርዳታ ጥያቄ", message: txt }) });
      }
    } catch(err) {}
    toast("መልእክትዎ ለ Admin: adissu ተልኳል! እናመሰግናለን");
    if (input) input.value = "";
  });
}

if($("menuLangToggleBtn")) {
  $("menuLangToggleBtn").addEventListener("click", () => {
    huluLang = huluLang === "en" ? "am" : "en";
    localStorage.setItem("hulu_lang", huluLang);
    updateLang();
    $("floatingMenuPopup").hidden = true;
  });
}

if($("tabNewTicket")) {
  $("tabNewTicket").addEventListener("click", () => showSupportTab("new"));
  $("tabMyTickets").addEventListener("click", () => { showSupportTab("my"); loadMyTickets(); });
  $("supportForm").addEventListener("submit", async e => {
    e.preventDefault();
    const formData = new FormData(e.target);
    try {
      await api("/support", { method: "POST", body: JSON.stringify(Object.fromEntries(formData)) });
      toast("Support message sent!");
      e.target.reset();
      showSupportTab("my"); loadMyTickets();
    } catch(err) { toast(err.message, true); }
  });
}
function showSupportTab(tab) {
  if (tab === "new") {
    $("tabNewTicket").classList.add("active"); $("tabMyTickets").classList.remove("active");
    $("supportForm").hidden = false; $("myTickets").hidden = true;
  } else {
    $("tabMyTickets").classList.add("active"); $("tabNewTicket").classList.remove("active");
    $("myTickets").hidden = false; $("supportForm").hidden = true;
  }
}
async function loadMyTickets() {
  try {
    const res = await api("/support/my");
    $("myTickets").innerHTML = res.messages.length === 0 ? "<div class='empty-card'>No tickets found</div>" : res.messages.map(m => `
      <div class="ticket-card">
        <h4>${escapeHtml(m.subject)} <span>${m.status.toUpperCase()}</span></h4>
        <p>${escapeHtml(m.message)}</p>
        ${m.admin_reply ? `<div class="ticket-reply"><strong>Admin:</strong> ${escapeHtml(m.admin_reply)}</div>` : ''}
      </div>
    `).join("");
  } catch(e) { toast(e.message, true); }
}

async function loadPaymentAccounts() {
  try {
    const res = await api("/payment-accounts");
    let accounts = res && res.accounts ? res.accounts : [];
    if (!accounts.length) {
      accounts = [{ id: 1, method: "TeleBirr", account_number: "0951666750", account_name: "Abrham", is_active: true }];
    }
    window.activePaymentAccounts = accounts;

    const renderBox = (containerId) => {
      const el = document.getElementById(containerId);
      if (!el) return;
      let html = `
        <div style="font-size:12px;color:var(--habesha-gold, #f3ca56);margin-bottom:8px;font-weight:700;display:flex;align-items:center;justify-content:space-between;letter-spacing:0.5px;">
          <span>📱 የክፍያ መላኪያ ሂሳቦች (DEPOSIT ACCOUNTS)</span>
          <span style="font-size:10px;background:#10b98122;color:#10b981;border:1px solid #10b98144;padding:2px 6px;border-radius:10px;">ACTIVE</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
      `;
      accounts.forEach(a => {
        const isTele = (a.method || "").toLowerCase().includes("tele");
        html += `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:rgba(255,255,255,0.04);border-radius:6px;border:1px solid ${isTele ? 'rgba(59,130,246,0.3)' : 'rgba(255,255,255,0.08)'};">
            <div>
              <div style="font-weight:bold;color:${isTele ? '#60a5fa' : '#fff'};font-size:13px;display:flex;align-items:center;gap:5px;">
                ${isTele ? '📱' : '🏦'} ${escapeHtml(a.method)}
                ${isTele ? '<span style="font-size:10px;background:#3b82f622;color:#60a5fa;padding:1px 5px;border-radius:4px;">RECOMMENDED</span>' : ''}
              </div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:2px;">
                ስም: <b>${escapeHtml(a.account_name)}</b>
              </div>
            </div>
            <div style="text-align:right;">
              <code style="font-size:14px;font-weight:bold;color:#facc15;background:rgba(0,0,0,0.3);padding:2px 6px;border-radius:4px;letter-spacing:0.5px;">${escapeHtml(a.account_number)}</code>
            </div>
          </div>
        `;
      });
      html += `</div>`;
      el.innerHTML = html;
      el.style.display = "block";
    };

    renderBox("paymentAccountsContainer");
    renderBox("modalPaymentAccountsContainer");

    // Ensure TeleBirr is present and selected in method selects
    ["#depositForm select[name='method']", "#modalDepositForm select[name='method']"].forEach(selector => {
      const select = document.querySelector(selector);
      if (select) {
        let hasTele = false;
        for (let i = 0; i < select.options.length; i++) {
          if (select.options[i].value.toLowerCase().includes("tele")) {
            hasTele = true;
            break;
          }
        }
        if (!hasTele) {
          const opt = document.createElement("option");
          opt.value = "TeleBirr";
          opt.textContent = "TeleBirr";
          select.prepend(opt);
        }
      }
    });
  } catch(e) {
    console.error("loadPaymentAccounts note:", e);
  }
}
window.loadPaymentAccounts = loadPaymentAccounts;
loadPaymentAccounts();

// Check if launched with deposit query parameter
try {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("action") === "deposit") {
    const preMethod = urlParams.get("method");
    setTimeout(() => {
      if (typeof openTelegramModal === "function") {
        openTelegramModal("depositModal");
        if (preMethod) {
          const methodSelect = document.querySelector("#modalDepositForm select[name='method']");
          if (methodSelect) {
            for (let i = 0; i < methodSelect.options.length; i++) {
              const optVal = methodSelect.options[i].value.toLowerCase().replace(/[^a-z]/g, "");
              const targetVal = preMethod.toLowerCase().replace(/[^a-z]/g, "");
              if (optVal === targetVal || optVal.includes(targetVal) || targetVal.includes(optVal)) {
                methodSelect.selectedIndex = i;
                methodSelect.dispatchEvent(new Event("change"));
                break;
              }
            }
          }
        }
      }
    }, 400);
  }
} catch (e) {
  console.warn("Error checking urlParams:", e);
}

// VIP Room State & Logic
let vipSelectedCards = new Set();
let vipCountdownInterval = null;

window.switchToVipRoomView = function() {
  if (typeof winnersAutoRestartTimeout !== "undefined" && winnersAutoRestartTimeout) {
    clearTimeout(winnersAutoRestartTimeout);
    winnersAutoRestartTimeout = null;
  }
  
  // 1. Hide modal backdrop immediately
  if ($("vipModal")) $("vipModal").hidden = true;
  telegramModalIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  if ($("telegramKeyboard")) $("telegramKeyboard").hidden = true;
  if ($("telegramChatState")) $("telegramChatState").hidden = true;
  if ($("telegramVipChatState")) $("telegramVipChatState").hidden = true;
  if ($("telegramDepositChatState")) $("telegramDepositChatState").hidden = true;
  if ($("telegramDepositTypeKeyboard")) $("telegramDepositTypeKeyboard").hidden = true;
  if ($("telegramDepositMethodKeyboard")) $("telegramDepositMethodKeyboard").hidden = true;
  if ($("telegramDepositConfirmKeyboard")) $("telegramDepositConfirmKeyboard").hidden = true;
  if ($("floatingMenuPopup")) $("floatingMenuPopup").hidden = true;

  // 2. Hide other game views
  if ($("huluCardSelectionView")) $("huluCardSelectionView").hidden = true;
  if ($("huluLiveGameView")) $("huluLiveGameView").hidden = true;
  if ($("huluWinnersCelebrationView")) $("huluWinnersCelebrationView").hidden = true;
  if ($("huluGrandWinnerView")) $("huluGrandWinnerView").hidden = true;
  if ($("huluWaitingView")) $("huluWaitingView").hidden = true;
  if ($("tgTotalBetBtn")) $("tgTotalBetBtn").hidden = true;
  if ($("tgBingoBtn")) $("tgBingoBtn").hidden = true;

  // Hide the regular bottom bar for clean VIP room
  document.querySelectorAll(".hulu-bottom-bar").forEach(el => el.hidden = true);

  // 3. Show WebApp Modal and VIP Room
  const modal = $("huluBingoWebAppModal");
  if (modal) modal.hidden = false;

  const vipRoom = $("huluVipRoomView");
  if (vipRoom) vipRoom.hidden = false;

  if ($("playerApp")) $("playerApp").hidden = false;

  // 4. Initialize cards, timer, totals
  vipSelectedCards.clear();
  renderVipCardsGrid();
  startVipCountdown();
  updateVipTotals();

  // Populate balances from wallet
  const vipBal = state.wallet?.vip_balance ? Number(state.wallet.vip_balance).toFixed(2) + " ETB" : "0.00 ETB";
  if ($("vipPlayBalance")) $("vipPlayBalance").textContent = vipBal;
  document.querySelectorAll(".val-vip-chat").forEach(el => el.textContent = vipBal);
};

function renderVipCardsGrid() {
  const grid = $("vipCardsGrid");
  if (!grid) return;
  grid.innerHTML = "";
  for (let i = 1; i <= 50; i++) {
    const card = document.createElement("div");
    card.className = "vip-card-box" + (vipSelectedCards.has(i) ? " selected" : "");
    card.setAttribute("data-num", i);
    card.innerHTML = `<span class="vip-card-num">${i}</span>`;
    card.addEventListener("click", () => toggleVipCard(i, card));
    grid.appendChild(card);
  }
}

function toggleVipCard(num, el) {
  if (vipSelectedCards.has(num)) {
    vipSelectedCards.delete(num);
    el.classList.remove("selected");
  } else {
    const vipBal = Number(state.wallet?.vip_balance || 0);
    const requiredCost = (vipSelectedCards.size + 1) * 50;
    if (vipBal < requiredCost || vipBal < 50) {
      showInsufficientBalanceModal(vipBal, requiredCost, true);
      return;
    }
    if (vipSelectedCards.size >= 2) {
      toast("ከፍተኛ 2 ካርዶች ብቻ ነው መምረጥ የሚቻለው (Max 2 cards)!");
      return;
    }
    vipSelectedCards.add(num);
    el.classList.add("selected");
  }
  updateVipTotals();
}

function updateVipTotals() {
  const bar = $("vipBottomActionBar");
  const countText = $("vipSelectedCountText");
  const betText = $("vipTotalBetText");
  const size = vipSelectedCards.size;
  if (bar) {
    bar.hidden = (size === 0);
  }
  if (countText) {
    countText.textContent = size === 1 ? "1 ካርድ ተመርጧል" : `${size} ካርዶች ተመርጠዋል`;
  }
  if (betText) {
    betText.textContent = `${size * 50} ETB`;
  }
}

function startVipCountdown() {
  if (vipCountdownInterval) clearInterval(vipCountdownInterval);
  let seconds = 38;
  const numEl = $("vipCountdownNum");
  const secEl = $("vipSecondsLeft");
  const progEl = $("vipTimerProgress");
  const totalLength = 119;

  const update = () => {
    if (numEl) numEl.textContent = seconds;
    if (secEl) secEl.textContent = `${seconds} ሴ`;
    if (progEl) {
      const offset = totalLength - (seconds / 38) * totalLength;
      progEl.style.strokeDashoffset = offset;
    }
    if (seconds <= 0) {
      seconds = 38;
    } else {
      seconds--;
    }
  };
  update();
  vipCountdownInterval = setInterval(update, 1000);
}

// VIP listeners
function initVipListeners() {
  document.querySelectorAll("#btnJoinVipModal, .btn-join-vip, #btnEnterVipRoom").forEach(btn => {
    btn.onclick = function(e) {
      if (e) e.preventDefault();
      window.switchToVipRoomView();
    };
  });

  if ($("vipBackArrowBtn")) {
    $("vipBackArrowBtn").onclick = function(e) {
      if (e) e.preventDefault();
      if (typeof switchToCardSelectionView === "function") {
        switchToCardSelectionView();
      }
    };
  }

  if ($("vipDepositQuickBtn")) {
    $("vipDepositQuickBtn").onclick = function(e) {
      if (e) e.preventDefault();
      if (typeof openDepositTypeKeyboard === "function") {
        closeAllTelegramModals();
        openDepositTypeKeyboard();
      }
    };
  }

  if ($("vipPlaySubmitBtn")) {
    $("vipPlaySubmitBtn").onclick = function(e) {
      if (e) e.preventDefault();
      if (vipSelectedCards.size === 0) {
        toast("እባክዎ መጀመሪያ VIP ካርቴላ ይምረጡ!");
        return;
      }
      const vipBal = Number(state.wallet?.vip_balance || 0);
      if (vipBal < vipSelectedCards.size * 50 || vipBal < 50) {
        toast("❌ ቀሪ የ VIP ሂሳብዎ በቂ አይደለም! እባክዎ መጀመሪያ ገቢ ያድርጉ (Insufficient VIP Balance)", true);
        openTelegramModal("depositModal");
        return;
      }
      const totalCost = vipSelectedCards.size * 50;
      const curVip = Number(state.wallet?.vip_balance || 0);
      const newVip = Math.max(0, curVip - totalCost);
      if (!state.wallet) state.wallet = { main_balance: 0, play_balance: 0, vip_balance: newVip };
      else state.wallet.vip_balance = newVip;
      updateAllBalanceDisplays(state.wallet?.main_balance || 0, state.wallet?.play_balance || 0, newVip);
      toast(`VIP ካርቴላዎች ተመርጠዋል! ድምር: ${totalCost} ETB`);
      setTimeout(switchToLiveGameView, 600);
    };
  }
}

function initInsufficientBalanceModalListeners() {
  document.addEventListener("click", (e) => {
    if (e.target.closest("#btnIbClose")) {
      hideInsufficientBalanceModal();
      return;
    }
    if (e.target.closest("#btnIbDepositNow")) {
      hideInsufficientBalanceModal();
      if (!authStorage.getItem("hulu_token")) {
        openAuth("login");
        toast("እባክዎ መጀመሪያ ይግቡ ከዚያ ዲፖዚት ያድርጉ (Please login to deposit)");
        return;
      }
      if (typeof openTelegramModal === "function") {
        openTelegramModal("depositModal");
      } else if (typeof openDepositTypeKeyboard === "function") {
        openDepositTypeKeyboard();
      } else {
        const dep = $("depositModal");
        if (dep) dep.hidden = false;
      }
      return;
    }
    const modal = $("insufficientBalanceModal");
    if (modal && !modal.hidden && e.target === modal) {
      hideInsufficientBalanceModal();
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    initVipListeners();
    initInsufficientBalanceModalListeners();
  });
} else {
  initVipListeners();
  initInsufficientBalanceModalListeners();
}

// Global Delegated Card Pick & Range Tab handlers
document.addEventListener("click", (e) => {
  const cell = e.target.closest(".card-cell");
  if (cell) {
    if (cell._handledAt && (Date.now() - cell._handledAt) < 300) return;
    cell._handledAt = Date.now();
    const cardNum = Number(cell.dataset.card || cell.textContent.trim());
    if (cardNum && !isNaN(cardNum)) {
      const currentBal = Math.max(0, Number(getPlayerPlayBalance()) || 0);
      if (!selectedCardNumbers.has(cardNum) && (currentBal < 8 || currentBal < (selectedCardNumbers.size + 1) * 8)) {
        if (cell) cell.classList.remove("selected");
        document.querySelectorAll(`.card-cell[data-card="${cardNum}"]`).forEach(c => c.classList.remove("selected"));
        selectedCardNumbers.delete(cardNum);
        updateCardSelectionTotals();
        showInsufficientBalanceModal(currentBal, Math.max(8, (selectedCardNumbers.size + 1) * 8), false);
        return;
      }
      handleCartelaSelection(cell, cardNum);
    }
    return;
  }

  const tab = e.target.closest(".range-tab-btn");
  if (tab) {
    const start = parseInt(tab.dataset.start, 10) || 1;
    const end = parseInt(tab.dataset.end, 10) || 600;
    document.querySelectorAll(".range-tab-btn").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    const cells = document.querySelectorAll("#tgCardPickGrid .card-cell");
    if (cells.length > 0) {
      cells.forEach(c => {
        const num = Number(c.dataset.card || c.textContent.trim());
        if (num >= start && num <= end) {
          c.style.display = "";
        } else {
          c.style.display = "none";
        }
      });
    }
  }
});

// Auto-populate card pick grid on page load if present
function initCardGridOnLoad() {
  if ($("tgCardPickGrid") && $("tgCardPickGrid").children.length === 0) {
    renderCardSelectionGrid();
  }
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCardGridOnLoad);
} else {
  initCardGridOnLoad();
}

// Initial check for VIP query param
try {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("view") === "vip" || urlParams.get("action") === "vip") {
    setTimeout(() => {
      window.switchToVipRoomView();
    }, 300);
  }
} catch (e) {}
