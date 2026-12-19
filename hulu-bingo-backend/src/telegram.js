const crypto = require("crypto");
const jwt = require("jsonwebtoken");

class TelegramBingoService {
  constructor(options = {}) {
    this.pool = options.pool;
    this.io = options.io;
    this.token = process.env.TELEGRAM_BOT_TOKEN || "8608274368:AAE_kGjR_P61Ev2BQPbLgTdvoBYPyAJ1bPg";
    this.botUsername = process.env.TELEGRAM_BOT_USERNAME || "ABBingoBot";
    this.groupTitle = process.env.TELEGRAM_GROUP_TITLE || "Hbesha bingo";
    this.groupId = process.env.TELEGRAM_GROUP_ID ? Number(process.env.TELEGRAM_GROUP_ID) : -1002766090768;
    this.polling = false;
    this.pollingTimeout = null;
    this.lastUpdateId = 0;
    this.webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET || "habeshabingo_secret_2026";
    this.baseUrl = "https://api.telegram.org";
    this.botInfo = null;
    this.isSyncEnabled = true;
    this.publicUrl = (process.env.PUBLIC_APP_URL || "").trim().replace(/\/$/, "");
    this.userState = new Map();
    this.menuSyncedChats = new Set();
    this.gameEngine = null;
  }

  async ensureChatMenuButton(chatId, force = false) {
    if (!this.token || !chatId || String(chatId).startsWith("-")) return;
    if (!force && this.menuSyncedChats.has(chatId)) return;
    this.menuSyncedChats.add(chatId);
    try {
      await this.apiCall("setChatMenuButton", {
        chat_id: chatId,
        menu_button: {
          type: "commands"
        }
      });
    } catch (_) {}
  }

  async syncAllChatMenuButtons() {
    if (!this.token || !this.pool) return;
    try {
      const rows = (await this.pool.query("SELECT DISTINCT telegram_id FROM users WHERE telegram_id IS NOT NULL")).rows;
      for (const row of rows) {
        if (row.telegram_id) {
          await this.ensureChatMenuButton(row.telegram_id, true);
        }
      }
    } catch (_) {}
  }

  setGameEngine(engine) {
    this.gameEngine = engine;
  }

  async setPublicUrl(url) {
    if (!url) return;
    this.publicUrl = url.trim().replace(/\/$/, "");
    process.env.PUBLIC_APP_URL = this.publicUrl;
    console.log(`[Telegram] 🌐 Public App URL dynamically set to: ${this.publicUrl}`);

    if (this.publicUrl && !this.publicUrl.includes("localhost") && !this.publicUrl.includes("127.0.0.1")) {
      const targetWebhook = `${this.publicUrl}/api/telegram/webhook`;
      try {
        const res = await this.apiCall("setWebhook", {
          url: targetWebhook,
          secret_token: this.webhookSecret,
          drop_pending_updates: false,
          max_connections: 40
        });
        if (res && res.ok) {
          this.stopPolling();
          console.log(`[Telegram] ✅ Webhook successfully configured for @${this.botUsername} at: ${targetWebhook}`);
        } else {
          console.warn("[Telegram] Webhook note:", res?.description || res, "- activating polling fallback.");
          this.startPolling();
        }
      } catch (err) {
        console.warn("[Telegram] Could not set webhook, using polling fallback:", err.message);
        this.startPolling();
      }
    } else {
      try {
        await this.apiCall("deleteWebhook", { drop_pending_updates: false });
      } catch (_) {}
      this.startPolling();
    }
  }

  async createSessionForUser(user) {
    if (!user || !user.id || !this.pool) return null;
    const secret = process.env.JWT_SECRET;
    if (!secret) return null;
    try {
      const jti = crypto.randomUUID();
      const token = jwt.sign(
        { id: user.id, name: user.name, phone: user.phone, role: String(user.role || "PLAYER").toUpperCase() },
        secret,
        { expiresIn: "7d", jwtid: jti }
      );
      const hash = crypto.createHash("sha256").update(String(jti)).digest("hex");
      await this.pool.query(
        "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '7 days')",
        [user.id, hash]
      );
      return token;
    } catch (e) {
      console.warn("[Telegram] Could not create session for user:", e.message);
      return null;
    }
  }

  async getWebAppUrl(user, view = "") {
    let baseUrl = this.publicUrl || process.env.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL || "https://habesha-bingo-1-3jdi.onrender.com";
    baseUrl = baseUrl.replace(/\/$/, "");
    const params = [];
    if (user && user.id) {
      const token = await this.createSessionForUser(user);
      if (token) params.push(`auth_token=${encodeURIComponent(token)}`);
      params.push(`tg_user=${user.id}`);
    }
    if (view) params.push(`view=${encodeURIComponent(view)}`);
    params.push(`v=20261219-callerplay-v1`);
    params.push(`t=${Date.now()}`);
    return `${baseUrl}?${params.join("&")}`;
  }

  async init() {
    // Try to load persisted telegram settings from app_settings
    try {
      const rows = (await this.pool.query(
        "SELECT key, value FROM app_settings WHERE key LIKE 'telegram_%'"
      )).rows;
      for (const row of rows) {
        if (row.key === "telegram_bot_token" && row.value) this.token = row.value;
        if (row.key === "telegram_group_id" && row.value) this.groupId = Number(row.value);
        if (row.key === "telegram_group_title" && row.value) this.groupTitle = row.value;
        if (row.key === "telegram_sync_enabled") this.isSyncEnabled = row.value === "true";
      }
    } catch (e) {
      console.warn("[Telegram] Could not read app_settings for telegram config:", e.message);
    }

    if (!this.token) {
      console.log("[Telegram] TELEGRAM_BOT_TOKEN is not configured yet. Bot is standing by in setup mode.");
      return;
    }

    try {
      const me = await this.apiCall("getMe");
      if (me && me.ok) {
        this.botInfo = me.result;
        this.botUsername = me.result.username || this.botUsername;
        console.log(`[Telegram] Successfully connected as @${this.botUsername} (${me.result.first_name})`);

        // Configure full set of Telegram bot commands
        try {
          await this.apiCall("setMyCommands", {
            commands: [
              { command: "start", description: "🎮 ጨዋታ ጀምር / START AB BINGO" },
              { command: "deposit", description: "📥 ገቢ አድርግ (ዋና ከ10 ብር / VIP ከ50 ብር)" },
              { command: "withdraw", description: "📤 ወጪ አድርግ / Withdraw Funds" },
              { command: "balance", description: "💰 ቀሪ ሂሳብ / Wallet Balance" },
              { command: "play", description: "🎟 ዋና ጨዋታ ተጫወት (10 ETB)" },
              { command: "vip", description: "💎 VIP ክፍል ግባ (50 ETB)" },
              { command: "status", description: "📊 የቀጥታ ጨዋታ ሁኔታ" },
              { command: "card", description: "🎴 የቢንጎ ካርድዎን ይመልከቱ" },
              { command: "bingo", description: "🏆 ቢንጎ አሸንፍ / Claim Bingo!" },
              { command: "rules", description: "📜 የጨዋታ ህጎችና ደንቦች" },
              { command: "support", description: "🆘 የደንበኞች ድጋፍ / Contact Support" },
              { command: "language", description: "🌐 ቋንቋ ቀይር / Change Language" }
            ]
          });
          console.log("[Telegram] Full bot commands registered successfully");
        } catch (cErr) {
          console.warn("[Telegram] Could not set bot commands:", cErr.message);
        }

        // Configure Telegram Chat Menu Button as commands popup [ ✕ Menu ]
        try {
          await this.apiCall("setChatMenuButton", {
            menu_button: {
              type: "commands"
            }
          });
          console.log("[Telegram] Chat menu button configured as 'commands'");
          this.syncAllChatMenuButtons().catch(() => {});
        } catch (mErr) {
          console.warn("[Telegram] Could not set chat menu button:", mErr.message);
        }

        // Configure Webhook or fallback to polling with auto-recovery watchdog
        const publicUrl = this.publicUrl || process.env.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL || "";
        const webhookInfo = await this.apiCall("getWebhookInfo");
        
        if (publicUrl && !publicUrl.includes("localhost") && !publicUrl.includes("127.0.0.1")) {
          const targetWebhook = `${publicUrl.replace(/\/$/, "")}/api/telegram/webhook`;
          if (webhookInfo?.result?.url !== targetWebhook) {
            console.log(`[Telegram] Setting webhook to: ${targetWebhook}...`);
            const setRes = await this.apiCall("setWebhook", {
              url: targetWebhook,
              secret_token: this.webhookSecret,
              drop_pending_updates: false,
              max_connections: 40
            });
            if (setRes && setRes.ok) {
              console.log(`[Telegram] ✅ Webhook successfully configured for @${this.botUsername}`);
              this.stopPolling();
            } else {
              console.warn("[Telegram] Webhook could not be set yet:", setRes?.description || setRes, "- activating polling fallback.");
              this.startPolling();
            }
          } else {
            console.log(`[Telegram] ✅ Webhook active at: ${webhookInfo.result.url}`);
            this.stopPolling();
          }
        } else {
          try {
            if (webhookInfo?.result?.url) {
              await this.apiCall("deleteWebhook", { drop_pending_updates: false });
            }
          } catch (_) {}
          this.startPolling();
        }

        // Start continuous watchdog to ensure bot NEVER stays inactive
        this.startWatchdog();
      } else {
        console.warn("[Telegram] getMe returned error:", me);
      }
    } catch (e) {
      console.error("[Telegram] Init error:", e.message);
    }
  }

  async apiCall(method, body = {}) {
    if (!this.token) {
      throw new Error("Telegram Bot Token is not configured.");
    }
    const url = `${this.baseUrl}/bot${this.token}/${method}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    return await res.json();
  }

  async sendMessage(chatId, text, extra = {}) {
    if (!chatId) return null;
    try {
      return await this.apiCall("sendMessage", {
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        ...extra
      });
    } catch (e) {
      console.error(`[Telegram] Error sending message to ${chatId}:`, e.message);
      return null;
    }
  }

  async broadcastToGroup(text, extra = {}) {
    if (!this.isSyncEnabled) return null;
    if (!this.groupId) {
      console.log(`[Telegram] Broadcast skipped: Group ID for "${this.groupTitle}" not discovered yet.`);
      return null;
    }
    return await this.sendMessage(this.groupId, text, extra);
  }

  startPolling() {
    if (this.polling) return;
    this.polling = true;
    console.log(`[Telegram] Started polling for @${this.botUsername}...`);
    this.pollLoop();
  }

  stopPolling() {
    this.polling = false;
    if (this.pollingTimeout) {
      clearTimeout(this.pollingTimeout);
      this.pollingTimeout = null;
    }
    console.log("[Telegram] Stopped polling.");
  }

  async pollLoop() {
    if (!this.polling) return;
    try {
      const updates = await this.apiCall("getUpdates", {
        offset: this.lastUpdateId + 1,
        timeout: 20
      });
      if (updates && updates.ok && Array.isArray(updates.result)) {
        for (const update of updates.result) {
          this.lastUpdateId = Math.max(this.lastUpdateId, update.update_id);
          await this.handleUpdate(update);
        }
      }
    } catch (e) {
      if (!e.message?.includes("timeout") && !e.message?.includes("fetch")) {
        console.warn("[Telegram] Polling warning:", e.message);
      }
    }
    if (this.polling) {
      this.pollingTimeout = setTimeout(() => this.pollLoop(), 1000);
    }
  }

  startWatchdog() {
    if (this.watchdogInterval) clearInterval(this.watchdogInterval);
    this.watchdogInterval = setInterval(async () => {
      try {
        const publicUrl = this.publicUrl || process.env.PUBLIC_APP_URL || "";
        if (publicUrl && !publicUrl.includes("localhost") && !publicUrl.includes("127.0.0.1")) {
          const info = await this.apiCall("getWebhookInfo");
          const targetWebhook = `${publicUrl.replace(/\/$/, "")}/api/telegram/webhook`;
          if (!info?.result?.url || info?.result?.url !== targetWebhook) {
            console.warn(`[Telegram Watchdog] Webhook missing or altered, restoring to ${targetWebhook}...`);
            await this.apiCall("setWebhook", {
              url: targetWebhook,
              secret_token: this.webhookSecret,
              max_connections: 40
            });
          }
        } else if (this.polling) {
          if (!this.pollingTimeout) {
            console.warn("[Telegram Watchdog] Restarting stalled polling loop...");
            this.pollLoop();
          }
        }
      } catch (err) {
        console.warn("[Telegram Watchdog] Health check note:", err.message);
      }
    }, 5 * 60 * 1000);
  }

  async handleUpdate(update) {
    try {
      // 0. Handle callback query from inline buttons
      if (update.callback_query) {
        await this.handleCallbackQuery(update.callback_query);
        return;
      }

      // Handle bot added to group or promoted
      const chatMember = update.my_chat_member || update.chat_member;
      if (chatMember && chatMember.chat && (chatMember.chat.type === "group" || chatMember.chat.type === "supergroup")) {
        const c = chatMember.chat;
        const title = c.title || this.groupTitle;
        this.groupId = c.id;
        this.groupTitle = title;
        console.log(`[Telegram] 🎯 Bot membership updated in group "${title}" (ID: ${c.id})!`);
        await this.pool.query(
          "INSERT INTO app_settings(key, value, updated_at) VALUES ('telegram_group_id', $1, now()), ('telegram_group_title', $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
          [String(c.id), title]
        );
        await this.sendMessage(
          c.id,
          `🎮 <b>AB BINGO ወደ "${title}" ተገናኝቷል!</b>\n\nየቢንጎ ጨዋታው ከድረ-ገጹ ጋር በቀጥታ ተቀናጅቷል። ቁጥሮች፣ አሸናፊዎች እና ትኬቶች እዚህ በቅጽበት ይዘመናሉ!\n\nለመጀመር <b>/help</b> ወይም <b>/play</b> ይጫኑ።`
        );
        return;
      }

      const message = update.message || update.edited_message || update.channel_post;
      if (!message) return;

      const chat = message.chat;
      const rawText = (message.text || message.caption || "").trim();
      const text = rawText;

      // Handle photo/screenshot uploads during deposit confirmation
      if (!text && message.photo && message.photo.length > 0 && chat) {
        const state = this.userState.get(chat.id);
        if (state?.step === "deposit_confirm") {
          await this.sendMessage(
            chat.id,
            "📸 <b>የደረሰኝ ፎቶ ደርሶናል!</b>\n\n" +
            "እባክዎ ከደረሰኙ ላይ ያለውን ባለ 10 ፊደል/ቁጥር የማረጋገጫ ቁጥር (TxID - ለምሳሌ፡ <code>DA8109HG73</code>) ወይም ሙሉውን የባንክ/ቴሌብር SMS ጽፈው/ኮፒ አድርገው ይላኩ፤ ወዲያውኑ ገቢ ይደረግልዎታል።",
            {
              reply_markup: {
                inline_keyboard: [
                  [{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]
                ]
              }
            }
          );
          return;
        }
      }

      // Group auto-discovery
      if (chat && (chat.type === "group" || chat.type === "supergroup")) {
        const title = chat.title || "";
        const shouldLink = !this.groupId ||
          title.toLowerCase().includes("hbesha") ||
          title.toLowerCase().includes("habesha") ||
          title.toLowerCase() === this.groupTitle.toLowerCase() ||
          text.startsWith("/setgroup") ||
          text.startsWith("/connect") ||
          text.startsWith("/start");

        if (shouldLink && (!this.groupId || this.groupId !== chat.id)) {
          this.groupId = chat.id;
          this.groupTitle = title || this.groupTitle;
          console.log(`[Telegram] 🎯 Successfully linked group "${this.groupTitle}" (ID: ${chat.id}) to HABESHA BINGO!`);
          await this.pool.query(
            "INSERT INTO app_settings(key, value, updated_at) VALUES ('telegram_group_id', $1, now()), ('telegram_group_title', $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
            [String(chat.id), this.groupTitle]
          );
          await this.sendMessage(
            chat.id,
            `🎮 <b>AB BINGO ወደ "${this.groupTitle}" ተገናኝቷል!</b>\n\nየቢንጎ ጨዋታው ከድረ-ገጹ ጋር በቀጥታ ተቀናጅቷል።\n\nመመሪያዎችን ለማየት <b>/help</b> ይጫኑ።`
          );
        }
      }

      // Route commands or text
      if (chat && chat.id && !String(chat.id).startsWith("-")) {
        this.ensureChatMenuButton(chat.id).catch(() => {});
      }
      if (text.startsWith("/")) {
        await this.handleCommand(message);
      } else if (text) {
        await this.handleTextMessage(message);
      }
    } catch (e) {
      console.error("[Telegram] Error handling update:", e);
    }
  }

  // ==================== CALLBACK QUERIES ====================
  async handleCallbackQuery(cq) {
    const data = cq.data || "";
    const chatId = cq.message?.chat?.id;
    const from = cq.from;

    try {
      await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id });
    } catch (e) {}

    if (!chatId) return;

    this.ensureChatMenuButton(chatId).catch(() => {});
    let user = await this.getOrCreateTelegramUser(from);

    if (data === "cmd_deposit") {
      await this.cmdDepositStep1(chatId, user);
    } else if (data.startsWith("dep_target:")) {
      const targetKey = data.split(":")[1];
      const target = targetKey === "vip" ? "💎 VIP ክፍል" : "🎮 ዋና ጨዋታ";
      await this.cmdDepositStep2_Amount(chatId, target);
    } else if (data.startsWith("dep_amt:")) {
      const amtStr = data.split(":")[1];
      const currentState = this.userState.get(chatId) || {};
      const target = currentState.target || "🎮 ዋና ጨዋታ";
      const isVip = target.includes("VIP");
      const minDeposit = isVip ? 50 : 10;

      if (amtStr === "custom") {
        this.userState.set(chatId, { step: "deposit_amount", target });
        await this.sendMessage(
          chatId,
          `💸 <b>የገቢ መጠን ያስገቡ (Deposit Amount)</b>\n🎯 Target: <b>${target}</b>\n💡 <i>ዝቅተኛው መጠን: <b>${minDeposit} ETB</b></i>\n\nእባክዎን ማስገባት የሚፈልጉትን የብር መጠን እዚህ ጽፈው ይላኩ (ለምሳሌ፡ ${isVip ? 150 : 35}):`,
          {
            reply_markup: {
              inline_keyboard: [[{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]]
            }
          }
        );
      } else {
        const amount = Number(amtStr) || minDeposit;
        await this.cmdDepositStep3_Method(chatId, target, amount);
      }
    } else if (data.startsWith("dep_method:")) {
      const methodKey = data.split(":")[1];
      const methodMap = {
        telebirr: "TeleBirr",
        cbe: "CBE Birr",
        mpesa: "MPesa",
        ebirr: "E-Birr"
      };
      const method = methodMap[methodKey] || "TeleBirr";
      await this.cmdDepositStep4_Instruction(chatId, user, method);
    } else if (data.startsWith("dep_switch:")) {
      const newMethod = data.split(":")[1];
      const currentState = this.userState.get(chatId) || {};
      const target = currentState.target || "🎮 ዋና ጨዋታ";
      const amount = currentState.amount || 10;
      this.userState.set(chatId, { step: "deposit_confirm", target, method: newMethod, amount });
      await this.cmdDepositStep4_Instruction(chatId, user, newMethod);
    } else if (data === "dep_confirm") {
      await this.sendMessage(chatId, `📲 <b>የግብይት ቁጥር (Txn ID) ያስገቡ</b>\n\nከባንክ የደረሰዎትን የክፍያ ማረጋገጫ ቁጥር (Txn ID) ወይም ሙሉውን SMS እዚህ መልሰው ይላኩ/ይለጥፉ:`, {
        reply_markup: {
          inline_keyboard: [[{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]]
        }
      });
    } else if (data === "cmd_withdraw") {
      await this.cmdWithdrawStep1(chatId, user);
    } else if (data.startsWith("with_method:")) {
      const methodKey = data.split(":")[1];
      const method = methodKey === "cbe" ? "CBE Birr" : "TeleBirr";
      await this.cmdWithdrawStep2_Amount(chatId, user, method);
    } else if (data.startsWith("with_amt:")) {
      const amtStr = data.split(":")[1];
      const currentState = this.userState.get(chatId) || {};
      const method = currentState.withdrawMethod || "TeleBirr";
      const balRow = (await this.pool.query("SELECT main_balance FROM wallets WHERE user_id = $1", [user?.id || 0])).rows[0];
      const balance = Number(balRow?.main_balance || 0);

      if (amtStr === "custom") {
        this.userState.set(chatId, { step: "withdraw_amount", withdrawMethod: method });
        await this.sendMessage(chatId, `📤 <b>የማውጫ መጠን ያስገቡ</b>\n💰 ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n\nማውጣት የሚፈልጉትን የብር መጠን እዚህ ጽፈው ይላኩ (ቢያንስ 100 ETB):`, {
          reply_markup: {
            inline_keyboard: [[{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]]
          }
        });
      } else {
        let amount = amtStr === "all" ? Math.floor(balance) : Number(amtStr);
        if (amount < 100) amount = 100;
        await this.cmdWithdrawStep3_AccountPrompt(chatId, user, method, amount);
      }
    } else if (data === "cmd_balance") {
      await this.cmdBalance(chatId, user);
    } else if (data === "cmd_play") {
      await this.cmdJoinOrPlayPrompt(chatId, user);
    } else if (data === "cmd_buy") {
      await this.cmdJoinGame(chatId, user);
    } else if (data === "cmd_buy_vip") {
      await this.cmdJoinVipGame(chatId, user);
    } else if (data === "cmd_transfer_vip") {
      await this.cmdTransferMainToVip(chatId, user);
    } else if (data === "cmd_status") {
      await this.cmdGameStatus(chatId);
    } else if (data === "cmd_card") {
      await this.cmdMyCard(chatId, user);
    } else if (data === "cmd_vip") {
      await this.cmdVIPRoom(chatId, user);
    } else if (data === "cmd_support") {
      await this.cmdSupport(chatId);
    } else if (data === "cmd_referral") {
      await this.cmdReferralInfo(chatId, user);
    } else if (data === "cmd_promoter") {
      await this.cmdPromoterInfo(chatId, user);
    } else if (data === "cmd_language") {
      await this.cmdLanguage(chatId, user);
    } else if (data === "cmd_rules") {
      await this.cmdRules(chatId);
    } else if (data === "cmd_cancel") {
      await this.cmdCancel(chatId);
    } else if (data === "lang_am") {
      await this.sendMessage(chatId, "✅ <b>ቋንቋ ወደ አማርኛ ተቀይሯል!</b>", { reply_markup: this.getMainKeyboard() });
    } else if (data === "lang_en") {
      await this.sendMessage(chatId, "✅ <b>Language set to English!</b>", { reply_markup: this.getMainKeyboard() });
    } else if (data.startsWith("admin_dep_approve:")) {
      const txId = Number(data.split(":")[1]);
      const isAdmin = await this.isAuthorizedAdmin(chatId, from, user);
      if (isAdmin) {
        const ok = await this.approveDepositTransaction(txId, user?.id || 1);
        if (ok) {
          try {
            await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id, text: "✅ ተቀማጩ በተሳካ ሁኔታ ጸድቋል!" });
            if (cq.message) {
              await this.apiCall("editMessageText", {
                chat_id: chatId,
                message_id: cq.message.message_id,
                text: `${cq.message.text || ""}\n\n✅ <b>በ ${user?.name || from.first_name || "Admin"} ጸድቋል (Approved)!</b>`,
                parse_mode: "HTML"
              });
            }
          } catch (_) {}
        } else {
          try {
            await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id, text: "⚠️ ይህ ጥያቄ አስቀድሞ ተስተናግዷል ወይም አልተገኘም።", show_alert: true });
          } catch (_) {}
        }
      } else {
        try {
          await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id, text: "⛔ ይህን ለማድረግ የአድሚን ፈቃድ ያስፈልጋል።", show_alert: true });
        } catch (_) {}
      }
    } else if (data.startsWith("admin_dep_reject:")) {
      const txId = Number(data.split(":")[1]);
      const isAdmin = await this.isAuthorizedAdmin(chatId, from, user);
      if (isAdmin) {
        const ok = await this.rejectDepositTransaction(txId, user?.id || 1);
        if (ok) {
          try {
            await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id, text: "❌ ተቀማጩ ውድቅ ተደርጓል!" });
            if (cq.message) {
              await this.apiCall("editMessageText", {
                chat_id: chatId,
                message_id: cq.message.message_id,
                text: `${cq.message.text || ""}\n\n❌ <b>በ ${user?.name || from.first_name || "Admin"} ውድቅ ተደርጓል (Rejected).</b>`,
                parse_mode: "HTML"
              });
            }
          } catch (_) {}
        } else {
          try {
            await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id, text: "⚠️ ይህ ጥያቄ አስቀድሞ ተስተናግዷል ወይም አልተገኘም።", show_alert: true });
          } catch (_) {}
        }
      } else {
        try {
          await this.apiCall("answerCallbackQuery", { callback_query_id: cq.id, text: "⛔ ይህን ለማድረግ የአድሚን ፈቃድ ያስፈልጋል።", show_alert: true });
        } catch (_) {}
      }
    }
  }

  // ==================== COMMAND ROUTER ====================
  async handleCommand(msg) {
    const chatId = msg.chat.id;
    const from = msg.from;
    const isGroup = msg.chat.type === "group" || msg.chat.type === "supergroup";
    const parts = (msg.text || "").split(/\s+/);
    const rawCmd = parts[0].toLowerCase().split("@")[0];

    let user = await this.getOrCreateTelegramUser(from);

    switch (rawCmd) {
      case "/start":
        await this.cmdStart(chatId, from, user, isGroup);
        break;
      case "/deposit":
        await this.cmdDepositStep1(chatId, user);
        break;
      case "/withdraw":
        await this.cmdWithdrawStep1(chatId, user);
        break;
      case "/balance":
      case "/wallet":
        await this.cmdBalance(chatId, user);
        break;
      case "/play":
      case "/join":
        await this.cmdJoinOrPlayPrompt(chatId, user);
        break;
      case "/buy":
        await this.cmdJoinGame(chatId, user);
        break;
      case "/vip":
        await this.cmdVIPRoom(chatId, user);
        break;
      case "/buy_vip":
        await this.cmdJoinVipGame(chatId, user);
        break;
      case "/card":
      case "/ticket":
        await this.cmdMyCard(chatId, user);
        break;
      case "/game":
      case "/status":
        await this.cmdGameStatus(chatId);
        break;
      case "/bingo":
      case "/claim":
        await this.cmdClaimBingo(chatId, user);
        break;
      case "/support":
      case "/contact":
        await this.cmdSupport(chatId);
        break;
      case "/rules":
      case "/rule":
        await this.cmdRules(chatId);
        break;
      case "/language":
      case "/lang":
        await this.cmdLanguage(chatId, user);
        break;
      case "/referral":
      case "/invite":
        await this.cmdReferralInfo(chatId, user);
        break;
      case "/promoter":
        await this.cmdPromoterInfo(chatId, user);
        break;
      case "/help":
        await this.cmdHelp(chatId, isGroup);
        break;
      case "/cancel":
        await this.cmdCancel(chatId);
        break;
      case "/link":
        await this.cmdLinkAccount(chatId, user, parts[1], parts[2]);
        break;
      default:
        break;
    }
  }

  // ==================== PERSISTENT KEYBOARD ====================
  getMainKeyboard(customUrl) {
    let webAppUrl = customUrl || this.publicUrl || process.env.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL || "https://habesha-bingo-1-3jdi.onrender.com";
    if (webAppUrl && webAppUrl.startsWith("https://")) {
      webAppUrl = webAppUrl.replace(/\/$/, "");
      const sep = webAppUrl.includes("?") ? "&" : "?";
      webAppUrl = `${webAppUrl}${sep}v=20261219-callerplay-v1&t=${Date.now()}`;
    }
    const playBtn = webAppUrl && webAppUrl.startsWith("https://")
      ? { text: "🎮 ጨዋታውን ይክፈቱ (Play)", web_app: { url: webAppUrl } }
      : { text: "🎮 ጨዋታ ጀምር (Play)" };
    return {
      keyboard: [
        [playBtn],
        [{ text: "💰 ሂሳብ" }, { text: "📥 ገቢ ለማድረግ" }],
        [{ text: "📤 ወጪ ለማድረግ" }, { text: "💎 VIP ክፍል" }],
        [{ text: "🎟 ትኬት ቁረጥ (10 ETB)" }, { text: "📊 የጨዋታ ሁኔታ" }],
        [{ text: "🔗 ጋብዝ & አግኝ" }, { text: "⭐ Special Promoter" }],
        [{ text: "🆘 እርዳታ" }, { text: "📜 ደንቦች" }]
      ],
      resize_keyboard: true,
      one_time_keyboard: false
    };
  }

  // ==================== START FLOW ====================
  async cmdStart(chatId, from, user, isGroup) {
    if (!isGroup) {
      this.ensureChatMenuButton(chatId, true).catch(() => {});
    }
    let mainBal = 0;
    let playBal = 0;
    let vipBal = 0;
    try {
      if (user?.id) {
        const balRow = (await this.pool.query("SELECT main_balance, play_balance, vip_balance FROM wallets WHERE user_id = $1", [user.id])).rows[0];
        mainBal = Number(balRow?.main_balance ?? 0);
        playBal = Number(balRow?.play_balance ?? 0);
        vipBal = Number(balRow?.vip_balance ?? 0);
      }
    } catch (e) {
      mainBal = Number(user?.main_balance || 0);
      playBal = Number(user?.play_balance || 0);
      vipBal = Number(user?.vip_balance || 0);
    }

    const userName = user ? user.name : (from.first_name || "ተጫዋች");
    const playUrl = await this.getWebAppUrl(user);

    // If zero balance, emphasize Deposit as the first step!
    if (playBal <= 0 && mainBal <= 0 && vipBal <= 0) {
      const text = `🎉 <b>እንኳን ወደ AB BINGO በደህና መጡ!</b>\n\n` +
        "" +
        `💰 ዋና ሂሳብ: <b>0.00 ETB</b>\n` +
        `💎 VIP ሂሳብ: <b>0.00 ETB</b>\n\n` +
        `⚠️ <b>ጨዋታ ከመጀመርዎ በፊት እባክዎ መጀመሪያ ሂሳብዎን ይሙሉ (Deposit ያድርጉ)!</b>\n\n` +
        `🎮 <b>ዋናው ጨዋታ (Main Game):</b> ከ <b>10 ብር ጀምሮ</b>\n` +
        `💎 <b>VIP ክፍል (VIP Room):</b> ከ <b>50 ብር ጀምሮ</b>\n\n` +
        `በ TeleBirr፣ CBE Birr፣ MPesa ወይም E-Birr በቀላሉ ገቢ ማድረግ ይችላሉ።\n` +
        `ለመጀመር ከታች ያለውን <b>"📥 ሂሳብ ገቢ አድርግ (Deposit)"</b> ይጫኑ:`;

      await this.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "📥 ሂሳብ ገቢ አድርግ (Deposit Fund)", callback_data: "cmd_deposit" }],
            [{ text: "🎮 ጨዋታውን በ WebApp ክፈት", web_app: { url: playUrl } }],
            [
              { text: "💎 VIP ክፍል (VIP Room)", callback_data: "cmd_vip" },
              { text: "🆘 እርዳታ (Support)", callback_data: "cmd_support" }
            ]
          ]
        }
      });
    } else {
      const text = `🎉 <b>እንኳን ወደ AB BINGO በደህና መጡ!</b>\n\n` +
        "" +
        `🎮 መጫወቻ ሂሳብ: <b>${playBal.toFixed(2)} ETB</b>\n` +
        `💰 ዋና ሂሳብ: <b>${mainBal.toFixed(2)} ETB</b>\n` +
        `💎 VIP ሂሳብ: <b>${vipBal.toFixed(2)} ETB</b>\n\n` +
        `✅ <b>ሂሳብዎ ዝግጁ ነው!</b> አሁኑኑ መጫወት ይችላሉ፡\n` +
        `🎮 ዋናው ጨዋታ: <b>10 ETB</b>\n` +
        `💎 VIP ክፍል: <b>50 ETB</b>\n\n` +
        `ከታች ካሉት አማራጮች ይምረጡ:`;

      await this.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎮 ጨዋታውን ጀምር (Start Playing)", web_app: { url: playUrl } }],
            [
              { text: "🎟 እዚሁ ትኬት ቁረጥ (10 ETB)", callback_data: "cmd_buy" },
              { text: "💎 VIP ክፍል (50 ETB)", callback_data: "cmd_vip" }
            ],
            [
              { text: "📥 ተጨማሪ ገቢ (Deposit)", callback_data: "cmd_deposit" },
              { text: "📤 ወጪ አድርግ (Withdraw)", callback_data: "cmd_withdraw" }
            ],
            [
              { text: "📊 የጨዋታ ሁኔታ (Status)", callback_data: "cmd_status" },
              { text: "🆘 እርዳታ (Support)", callback_data: "cmd_support" }
            ]
          ]
        }
      });
    }

    if (!isGroup) {
      await this.sendMessage(chatId, `📋 ከታች ባለው ሜኑ አማራጮችን በማንኛውም ሰዓት መጠቀም ይችላሉ:`, {
        reply_markup: this.getMainKeyboard(playUrl)
      });
    }
  }

  // ==================== DEPOSIT FLOW ====================
  // Step 1: Select Game (Main from 10 ETB, VIP from 50 ETB)
  async cmdDepositStep1(chatId, user) {
    this.userState.set(chatId, { step: "deposit_target" });
    const text = `📥 <b>ገንዘብ ማስገቢያ (Deposit Funds)</b>\n\n` +
      `እባክዎ ገቢ ማድረግ የሚፈልጉበትን የጨዋታ አይነት ይምረጡ:\n\n` +
      `🎮 <b>ዋናው ጨዋታ (Main Game):</b> ከ <b>10 ብር ጀምሮ</b>\n` +
      `💎 <b>VIP ክፍል (VIP Room):</b> ከ <b>50 ብር ጀምሮ</b>`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🎮 ዋና ጨዋታ (ከ 10 ብር ጀምሮ)", callback_data: "dep_target:main" },
            { text: "💎 VIP ክፍል (ከ 50 ብር ጀምሮ)", callback_data: "dep_target:vip" }
          ],
          [{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]
        ]
      }
    });
  }

  // Step 2: Select Amount
  async cmdDepositStep2_Amount(chatId, target = "🎮 ዋና ጨዋታ") {
    this.userState.set(chatId, { step: "deposit_amount", target });
    const isVip = target.includes("VIP");

    let text = "";
    let buttons = [];

    if (isVip) {
      text = `💸 <b>የ VIP ገቢ መጠን ይምረጡ (VIP Deposit)</b>\n` +
        `🎯 Target: <b>${target}</b>\n` +
        `💡 <i>ዝቅተኛው የ VIP ማስገቢያ: <b>50 ETB</b></i>\n\n` +
        `እባክዎ ገቢ ማድረግ የሚፈልጉትን የብር መጠን ይምረጡ ወይም ጽፈው ይላኩ:`;
      buttons = [
        [
          { text: "50 ETB", callback_data: "dep_amt:50" },
          { text: "100 ETB", callback_data: "dep_amt:100" },
          { text: "200 ETB", callback_data: "dep_amt:200" }
        ],
        [
          { text: "500 ETB", callback_data: "dep_amt:500" },
          { text: "1000 ETB", callback_data: "dep_amt:1000" },
          { text: "2000 ETB", callback_data: "dep_amt:2000" }
        ],
        [
          { text: "✏️ ሌላ መጠን ጻፍ (Custom)", callback_data: "dep_amt:custom" }
        ],
        [
          { text: "⬅️ ተመለስ", callback_data: "cmd_deposit" },
          { text: "❌ አቋርጥ", callback_data: "cmd_cancel" }
        ]
      ];
    } else {
      text = `💸 <b>የገቢ መጠን ይምረጡ (Deposit Amount)</b>\n` +
        `🎯 Target: <b>${target}</b>\n` +
        `💡 <i>ዝቅተኛው ማስገቢያ: <b>10 ETB</b></i>\n\n` +
        `እባክዎ ገቢ ማድረግ የሚፈልጉትን የብር መጠን ይምረጡ ወይም ጽፈው ይላኩ:`;
      buttons = [
        [
          { text: "10 ETB", callback_data: "dep_amt:10" },
          { text: "20 ETB", callback_data: "dep_amt:20" },
          { text: "50 ETB", callback_data: "dep_amt:50" }
        ],
        [
          { text: "100 ETB", callback_data: "dep_amt:100" },
          { text: "200 ETB", callback_data: "dep_amt:200" },
          { text: "500 ETB", callback_data: "dep_amt:500" }
        ],
        [
          { text: "✏️ ሌላ መጠን ጻፍ (Custom)", callback_data: "dep_amt:custom" }
        ],
        [
          { text: "⬅️ ተመለስ", callback_data: "cmd_deposit" },
          { text: "❌ አቋርጥ", callback_data: "cmd_cancel" }
        ]
      ];
    }

    await this.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: buttons }
    });
  }

  // Step 3: Payment Method
  async cmdDepositStep3_Method(chatId, target = "🎮 ዋና ጨዋታ", amount = 10) {
    this.userState.set(chatId, { step: "deposit_method", target, amount });
    const text = `💳 <b>የክፍያ ዘዴ ይምረጡ (Select Payment Method)</b>\n\n` +
      `💰 መጠን: <b>${amount} ETB</b>\n` +
      `🎯 Target: <b>${target}</b>\n\n` +
      `ገንዘብ ገቢ ለማድረግ የሚፈልጉትን የክፍያ አማራጭ ይምረጡ:`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📱 TeleBirr", callback_data: "dep_method:telebirr" },
            { text: "🏦 CBE Birr", callback_data: "dep_method:cbe" }
          ],
          [
            { text: "🟢 MPesa", callback_data: "dep_method:mpesa" },
            { text: "🟡 E-Birr", callback_data: "dep_method:ebirr" }
          ],
          [
            { text: "⬅️ መጠን ቀይር", callback_data: "dep_target:" + (target.includes("VIP") ? "vip" : "main") },
            { text: "❌ አቋርጥ", callback_data: "cmd_cancel" }
          ]
        ]
      }
    });
  }

  // Step 4: Transfer Instructions
  async cmdDepositStep4_Instruction(chatId, user, method = "TeleBirr") {
    const currentState = this.userState.get(chatId) || {};
    const target = currentState.target || "🎮 ዋና ጨዋታ";
    const amount = currentState.amount || 10;
    this.userState.set(chatId, { step: "deposit_confirm", target, method, amount });

    let receiverName = "Abrham";
    let receiverPhone = "0951666750";

    try {
      const acc = (await this.pool.query("SELECT account_number, account_name FROM payment_accounts WHERE method ILIKE $1 AND is_active = TRUE LIMIT 1", [method])).rows[0];
      if (acc) {
        receiverName = acc.account_name === "Tirualem" ? "Abrham" : acc.account_name;
        receiverPhone = acc.account_number;
      }
    } catch (_) {}

    if (!receiverPhone) {
      if (method === "TeleBirr") {
        receiverName = "Abrham";
        receiverPhone = "0951666750";
      } else if (method === "CBE Birr") {
        receiverName = "Abrham";
        receiverPhone = "0951666750";
      } else if (method === "MPesa") {
        receiverName = "Abrham";
        receiverPhone = "0726666750";
      } else if (method === "E-Birr") {
        receiverName = "Abdu";
        receiverPhone = "0919307468";
      }
    }

    const text = `🔄 <b>የክፍያ መመሪያ (${method})</b>\n\n` +
      `1️⃣ <b>${amount} ETB</b> በ <b>${method}</b> ወደዚህ ቁጥር ይላኩ:\n` +
      `👉 <code>${receiverPhone}</code> (<b>${receiverName}</b>)\n\n` +
      `2️⃣ ክፍያውን ከፈጸሙ በኋላ ከባንክ የሚደርስዎትን <b>Txn ID</b> ኮፒ ያድርጉ።\n\n` +
      `3️⃣ የደረሰዎትን <b>Transaction ID</b> (ወይም ሙሉውን SMS) እዚህ ጋር ጽፈው ይላኩ/ይለጥፉ:`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "✅ ከፍያለሁ / Txn ID አስገባ (Confirm)", callback_data: "dep_confirm" }],
          [{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]
        ]
      }
    });
  }

  escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  async isAuthorizedAdmin(chatId, from, user) {
    if (user && (user.role === "ADMIN" || user.role === "OWNER")) return true;
    if (user && user.phone === "0951666750") return true;
    if (user && (user.phone === process.env.OWNER_PHONE || user.phone === process.env.ADMIN_PHONE)) return true;
    if (process.env.ADMIN_TELEGRAM_ID && String(from?.id) === String(process.env.ADMIN_TELEGRAM_ID)) return true;
    if (chatId) {
      try {
        const member = await this.apiCall("getChatMember", { chat_id: chatId, user_id: from.id });
        if (member && (member.status === "creator" || member.status === "administrator")) {
          if (user?.id) {
            this.pool.query("UPDATE users SET role = 'ADMIN' WHERE id = $1", [user.id]).catch(() => {});
          }
          return true;
        }
      } catch (_) {}
    }
    return false;
  }

  parseReceipt(text) {
    if (!text || typeof text !== "string") return null;
    let raw = text.trim();
    if (raw.length < 4) return null;

    let amount = null;
    let txnId = null;
    let method = null;

    const lower = raw.toLowerCase();

    // 1. Detect method from text keywords
    if (lower.includes("cbe") || raw.includes("ንግድ ባንክ") || raw.includes("ሲቢኢ") || lower.includes("commercial bank")) {
      method = "CBE Birr";
    } else if (lower.includes("mpesa") || lower.includes("m-pesa") || raw.includes("ኤምፔሳ")) {
      method = "MPesa";
    } else if (lower.includes("ebirr") || lower.includes("e-birr") || raw.includes("ኢ-ብር") || raw.includes("ኢብር")) {
      method = "E-Birr";
    } else if (lower.includes("telebirr") || raw.includes("ቴሌብር") || raw.includes("ቴሌ") || lower.includes("tele") || lower.includes("127")) {
      method = "TeleBirr";
    }

    // 2. Detect TxID / Reference code with flexible labels (supports Txt ID, TxID, Txn ID, Transaction ID, Ref, Amharic labels, etc.)
    const labelMatch = raw.match(
      /(?:Txn\s*(?:\.?\s*ID|No|Number)?|Txt\s*(?:\.?\s*ID|No|Number)?|Tx\s*(?:\.?\s*ID|No|Number)?|Trx\s*(?:\.?\s*ID|No|Number)?|Trans\s*(?:\.?\s*ID|No|Number)?|Transaction\s*(?:ID|No|Number|Code|Ref)?|Ref(?:\s*No|\s*Number)?|Reference|Receipt\s*(?:ID|No|Number)?|የግብይት(?:\s*መለያ)?\s*ቁጥር(?:ዎ|ህ|ሽ|ኦ)?|መለያ\s*ቁጥር(?:ዎ|ህ|ሽ|ኦ)?|ትራንዛክሽን\s*(?:መለያ)?\s*ቁጥር(?:ዎ|ህ|ሽ|ኦ)?)(?:[:\s=.-]+|\s+(?:is|ነው|ናት)\s+)+([A-Za-z0-9_-]+)/i
    );
    if (labelMatch) {
      txnId = labelMatch[1].trim().replace(/[.።,]+$/, "");
    }

    // CBE FT code e.g. FT2428819034
    if (!txnId) {
      const ftMatch = raw.match(/\b(FT[0-9A-Za-z]{8,24})\b/i);
      if (ftMatch) {
        txnId = ftMatch[1].trim().replace(/[.።,]+$/, "");
        if (!method) method = "CBE Birr";
      }
    }

    // Telebirr 10-char standard transaction code pattern (e.g. DA8109HG73, DB42B1Y6B1)
    if (!txnId) {
      const teleMatch = raw.match(/\b([A-Za-z]{2}[0-9A-Za-z]{8})\b/);
      if (teleMatch) {
        const cand = teleMatch[1].trim();
        if (!/^(TRANSFERRED|TRANSACTION|COMMERCIAL|HabeshaBin)$/i.test(cand)) {
          txnId = cand;
          if (!method) method = "TeleBirr";
        }
      }
    }

    // Stripped label prefix (e.g. "Txt ID DA8109HG73" or "TxID: 1029384756")
    if (!txnId) {
      const stripped = raw.replace(/^(?:Txt\s*ID|Tx\s*ID|TxID|Txn\s*ID|Transaction\s*ID|ID)[:\s=-]*/i, "").trim().replace(/[.።,]+$/, "");
      if (/^[A-Za-z0-9_-]{6,35}$/.test(stripped)) {
        txnId = stripped;
      }
    }

    // Direct TxID input (single alphanumeric code, length 6 to 35, strip trailing punctuation)
    if (!txnId) {
      const cleanRaw = raw.replace(/[.።,;!]+$/, "").trim();
      if (/^[A-Za-z0-9_-]{6,35}$/.test(cleanRaw)) {
        txnId = cleanRaw;
      }
    }

    // Look for 10-14 digit number in text that isn't a phone number (not starting with 09, 07, 251)
    if (!txnId) {
      const digitMatches = raw.match(/\b([1-9][0-9]{9,13})\b/g);
      if (digitMatches && digitMatches.length > 0) {
        const candidate = digitMatches.find(d => !d.startsWith("09") && !d.startsWith("07") && !d.startsWith("251"));
        if (candidate) txnId = candidate;
      }
    }

    // Amharic trailing marker e.g. "DA8109HG73 ነው"
    if (!txnId) {
      const amhMatch = raw.match(/\b([A-Za-z0-9_-]{6,25})\b\s*(?:ነው|ናት|።|\.|$)/);
      if (amhMatch && !/^(transferred|payment|deposit|telebirr|bingo)$/i.test(amhMatch[1])) {
        txnId = amhMatch[1].trim();
      }
    }

    // 3. Detect Amount (prioritize transfer words over balance)
    const transferMatch = raw.match(/(?:transferred|received|sent|paid|ክፍያ|አስተላልፈዋል)\s*(?:ETB|Birr|ብር)?\s*([0-9]+(?:\.[0-9]{1,2})?)/i) ||
                         raw.match(/([0-9]+(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr|ብር)\s*(?:አስተላልፈዋል|ተከፍሏል|ተላልፏል)/i);
    if (transferMatch) {
      amount = Number(transferMatch[1]);
    } else {
      const lines = raw.split(/\r?\n/);
      for (const line of lines) {
        if (/balance|ቀሪ/i.test(line)) continue;
        const lineAmt = line.match(/(?:ETB|Birr|ብር)\s*([0-9]+(?:\.[0-9]{1,2})?)/i) ||
                        line.match(/([0-9]+(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr|ብር)/i);
        if (lineAmt) {
          amount = Number(lineAmt[1]);
          break;
        }
      }
      if (!amount) {
        const anyAmt = raw.match(/(?:ETB|Birr|ብር)\s*([0-9]+(?:\.[0-9]{1,2})?)/i) ||
                       raw.match(/([0-9]+(?:\.[0-9]{1,2})?)\s*(?:ETB|Birr|ብር)/i);
        if (anyAmt) amount = Number(anyAmt[1]);
      }
    }

    // Deduce method from TxID or Ethiopian SMS cues if not already set
    if (!method) {
      if (txnId && /^FT/i.test(txnId)) {
        method = "CBE Birr";
      } else if (txnId && /^[A-Za-z]{2}[0-9A-Za-z]{8}$/.test(txnId)) {
        method = "TeleBirr";
      } else if (raw.includes("አስተላልፈዋል") || raw.includes("የግብይት መለያ")) {
        method = "TeleBirr";
      }
    }

    return { amount, txnId, method };
  }

  // Step 5: Complete Deposit & Record Transaction (REAL MONEY ONLY)
  async cmdDepositComplete(chatId, user, inputMessage, parsedReceipt = null) {
    const currentState = this.userState.get(chatId) || {};
    const target = currentState.target || "🎮 ዋና ጨዋታ";
    const isVip = target.includes("VIP");
    const walletType = isVip ? "vip" : "play";
    const wCol = isVip ? "vip_balance" : "play_balance";
    const minDeposit = isVip ? 50 : 10;

    const trimmed = (inputMessage || "").trim();
    const parsed = parsedReceipt || this.parseReceipt(trimmed) || {};
    let method = parsed.method || currentState.method || "TeleBirr";
    let amount = parsed.amount || currentState.amount || minDeposit;
    let txnId = parsed.txnId;

    if (!txnId) {
      const stripped = trimmed.replace(/^(?:Txt\s*ID|Tx\s*ID|TxID|Txn\s*ID|Transaction\s*ID|ID)[:\s=-]*/i, "").trim().replace(/[.።,]+$/, "");
      if (stripped.length >= 4 && stripped.length <= 40 && /^[A-Za-z0-9_-]+$/.test(stripped)) {
        txnId = stripped;
        if (!parsed.method && /^[A-Za-z]{2}[0-9A-Za-z]{8}$/.test(txnId)) {
          method = "TeleBirr";
        }
      }
    }

    // If TxID looks like Telebirr (10 chars e.g. DA8109HG73), automatically switch method to TeleBirr
    if (txnId && /^[A-Za-z]{2}[0-9A-Za-z]{8}$/.test(txnId) && method === "E-Birr" && !parsedReceipt?.method) {
      method = "TeleBirr";
    }

    // STRICT REAL MONEY CHECK: Require valid transaction ID
    if (!txnId || txnId === "—" || txnId === "-" || txnId.length < 4) {
      this.userState.set(chatId, { step: "deposit_confirm", target, method, amount });
      await this.sendMessage(
        chatId,
        "⚠️ <b>ትክክለኛ የግብይት ማረጋገጫ ቁጥር (TxID / SMS) አልተገኘም!</b>\n\n" +
        `እባክዎ <b>${amount} ETB</b> በ <b>${method}</b> ከላኩ በኋላ ከባንክ/ቴሌብር የደረሰዎትን የማረጋገጫ ቁጥር (TxID - ለምሳሌ፡ <code>DA8109HG73</code>) ወይም ሙሉውን SMS እዚህ መልሰው ይላኩ/ይለጥፉ:\n\n` +
        `💡 <i>በሌላ የክፍያ ዘዴ ከላኩ ከታች ባሉት ቁልፎች መቀየር ይችላሉ:</i>`,
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: "📱 በ TeleBirr ነው የላኩት", callback_data: "dep_switch:TeleBirr" },
                { text: "🏦 በ CBE Birr", callback_data: "dep_switch:CBE Birr" }
              ],
              [
                { text: "🟡 በ E-Birr", callback_data: "dep_switch:E-Birr" },
                { text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }
              ]
            ]
          }
        }
      );
      return;
    }

    if (amount < minDeposit) {
      amount = minDeposit;
    }

    // Prevent duplicate submission of same TxID
    if (txnId && txnId.length >= 4) {
      const dup = (await this.pool.query("SELECT id, status FROM transactions WHERE reference = $1 AND type = 'deposit' LIMIT 1", [txnId])).rows[0];
      if (dup) {
        await this.sendMessage(
          chatId,
          "⚠️ <b>ይህ የክፍያ ቁጥር (TxID) አስቀድሞ ተመዝግቧል!</b>\n\nእባክዎ አዲስ ያደረጉትን ክፍያ ማረጋገጫ ያስገቡ ወይም አድሚን ያነጋግሩ።"
        );
        return;
      }
    }

    let transactionId = null;
    const isOwner = user && (user.role === "OWNER" || user.role === "ADMIN" || user.phone === "0951666750");
    const initialStatus = isOwner ? "completed" : "pending";

    if (user && this.pool) {
      try {
        if (isOwner) {
          await this.pool.query(
            "INSERT INTO wallets (user_id, main_balance, play_balance, vip_balance) VALUES ($1, 0, 0, 0) ON CONFLICT (user_id) DO NOTHING",
            [user.id]
          );
          await this.pool.query(
            `UPDATE wallets SET ${wCol} = ${wCol} + $1 WHERE user_id = $2`,
            [amount, user.id]
          );
        }
        const ins = await this.pool.query(
          `INSERT INTO transactions (user_id, type, wallet, amount, status, method, reference, provider, provider_reference, metadata)
           VALUES ($1, 'deposit', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [
            user.id,
            walletType,
            amount,
            initialStatus,
            method,
            txnId,
            method,
            txnId,
            JSON.stringify({
              source: "telegram_bot",
              chat_id: chatId,
              target,
              raw_input: trimmed,
              demo: false,
              owner_test: isOwner
            })
          ]
        );
        transactionId = ins.rows[0]?.id;

        if (!isOwner) {
          // Alert the admin group & admins with 1-click Approve/Reject buttons
          await this.notifyDepositPending(user.id, user.name, amount, method, txnId, user.phone, transactionId, trimmed);
        }
      } catch (dbErr) {
        console.warn("[Telegram] Could not save deposit transaction:", dbErr.message);
      }
    }

    this.userState.delete(chatId);

    const confirmationText = isOwner
      ? `🎉 <b>ክፍያዎ ተረጋግጧል!</b>\n\n` +
        `💰 መጠን: <b>${amount.toFixed(2)} ETB</b>\n` +
        `💳 ዘዴ: <b>${method}</b>\n` +
        `🔢 Txn ID: <code>${txnId}</code>\n` +
        `🎯 ዋሌት: <b>${isVip ? "💎 VIP ዋሌት" : "🎮 ዋና ዋሌት"}</b>\n\n` +
        `✅ <b>ገንዘቡ ወደ ዋሌትዎ ገብቷል!</b> አሁኑኑ ካርቴላ መቁረጥ ይችላሉ።`
      : `📩 <b>የክፍያ ማረጋገጫ ደረሰኝዎ ደርሶናል!</b>\n\n` +
        `💰 መጠን: <b>${amount.toFixed(2)} ETB</b>\n` +
        `💳 ዘዴ: <b>${method}</b>\n` +
        `🔢 Txn ID: <code>${txnId}</code>\n` +
        `🎯 ዋሌት: <b>${isVip ? "💎 VIP ዋሌት" : "🎮 ዋና ዋሌት"}</b>\n\n` +
        `⏳ <b>አድሚን ክፍያው መግባቱን እንዳረጋገጠ ወዲያውኑ ገቢ ይደረጋል (ይለቀቃል)!</b>\n` +
        `<i>ብር ሲገባ ወዲያውኑ መልእክት ይደርስዎታል።</i>`;

    await this.sendMessage(chatId, confirmationText, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "💰 ቀሪ ሂሳብ ይመልከቱ (Balance)", callback_data: "cmd_balance" }],
          [{ text: "🆘 እርዳታ (Support)", callback_data: "cmd_support" }]
        ]
      }
    });
  }

  // ==================== WITHDRAW FLOW ====================
  async cmdWithdrawStep1(chatId, user) {
    if (!user) {
      await this.sendMessage(chatId, "⚠️ እባክዎ መጀመሪያ /start በማድረግ አካውንትዎን ያግብሩ።");
      return;
    }

    let balance = 0;
    try {
      const balRow = (await this.pool.query("SELECT main_balance FROM wallets WHERE user_id = $1", [user.id])).rows[0];
      balance = Number(balRow?.main_balance || 0);
    } catch (e) {
      balance = Number(user.main_balance || 0);
    }

    if (balance < 100) {
      const text = `📤 <b>ወጪ ለማድረግ (Withdraw)</b>\n\n` +
        "" +
        `💰 ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n\n` +
        `⚠️ <b>ዝቅተኛው የማውጫ መጠን 100 ETB ነው።</b>\n` +
        `ያሸነፉትን ገንዘብ ወጪ ለማድረግ ቢያንስ 100 ETB ሊኖርዎት ይገባል።\n\n` +
        `ለመጫወት እና ለማሸነፍ ሂሳብዎን ይሙሉ:`;
      await this.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "📥 ሂሳብ ገቢ አድርግ (Deposit)", callback_data: "cmd_deposit" }],
            [{ text: "🎮 ጨዋታውን ይክፈቱ", callback_data: "cmd_play" }]
          ]
        }
      });
      return;
    }

    this.userState.set(chatId, { step: "withdraw_method", maxBalance: balance });
    const text = `📤 <b>ወጪ ለማድረግ (Withdraw Funds)</b>\n\n` +
      "" +
      `💰 ሊወጣ የሚችል ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n\n` +
      `ገንዘብዎ እንዲላክ የሚፈልጉበትን የክፍያ ዘዴ ይምረጡ:`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "📱 TeleBirr", callback_data: "with_method:telebirr" },
            { text: "🏦 CBE Birr", callback_data: "with_method:cbe" }
          ],
          [{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]
        ]
      }
    });
  }

  async cmdWithdrawStep2_Amount(chatId, user, method = "TeleBirr") {
    let balance = 0;
    try {
      const balRow = (await this.pool.query("SELECT main_balance FROM wallets WHERE user_id = $1", [user.id])).rows[0];
      balance = Number(balRow?.main_balance || 0);
    } catch (e) {
      balance = Number(user.main_balance || 0);
    }

    this.userState.set(chatId, { step: "withdraw_amount", withdrawMethod: method, maxBalance: balance });
    const text = `💸 <b>የማውጫ መጠን ይምረጡ (Withdrawal Amount)</b>\n\n` +
      `💳 ዘዴ: <b>${method}</b>\n` +
      `💰 ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n\n` +
      `ማውጣት የሚፈልጉትን የብር መጠን ይምረጡ ወይም ጽፈው ይላኩ:`;

    const buttons = [];
    const row1 = [{ text: "100 ETB", callback_data: "with_amt:100" }];
    if (balance >= 200) row1.push({ text: "200 ETB", callback_data: "with_amt:200" });
    if (balance >= 500) row1.push({ text: "500 ETB", callback_data: "with_amt:500" });
    buttons.push(row1);

    buttons.push([
      { text: `💰 ሙሉውን (${balance.toFixed(0)} ETB)`, callback_data: "with_amt:all" },
      { text: "✏️ ሌላ መጠን ጻፍ", callback_data: "with_amt:custom" }
    ]);
    buttons.push([
      { text: "⬅️ ተመለስ", callback_data: "cmd_withdraw" },
      { text: "❌ አቋርጥ", callback_data: "cmd_cancel" }
    ]);

    await this.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: buttons }
    });
  }

  async cmdWithdrawStep3_AccountPrompt(chatId, user, method = "TeleBirr", amount = 100) {
    this.userState.set(chatId, { step: "withdraw_account", withdrawMethod: method, withdrawAmount: amount });
    const text = `📱 <b>የተቀባይ መረጃ ያስገቡ</b>\n\n` +
      `💰 የወጣ መጠን: <b>${amount} ETB</b>\n` +
      `💳 ዘዴ: <b>${method}</b>\n\n` +
      `ገንዘቡ እንዲገባ የሚፈልጉትን የ <b>${method} ስልክ ወይም አካውንት ቁጥር</b> እዚህ ጽፈው ይላኩ:`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [[{ text: "❌ አቋርጥ (Cancel)", callback_data: "cmd_cancel" }]]
      }
    });
  }

  async cmdWithdrawComplete(chatId, user, account) {
    const currentState = this.userState.get(chatId) || {};
    const method = currentState.withdrawMethod || "TeleBirr";
    const amount = Number(currentState.withdrawAmount) || 100;
    const cleanAccount = (account || "").trim();

    if (!cleanAccount || cleanAccount.length < 5) {
      await this.sendMessage(chatId, "⚠️ <b>ትክክለኛ የስልክ ወይም የአካውንት ቁጥር ያስገቡ:</b>", {
        reply_markup: { inline_keyboard: [[{ text: "❌ አቋርጥ", callback_data: "cmd_cancel" }]] }
      });
      return;
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const wRow = (await client.query("SELECT main_balance FROM wallets WHERE user_id=$1 FOR UPDATE", [user.id])).rows[0];
      const before = Number(wRow?.main_balance || 0);

      if (before < amount) {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, `❌ <b>ቀሪ ሂሳብዎ በቂ አይደለም!</b>\nየእርስዎ ሂሳብ: <b>${before.toFixed(2)} ETB</b>\nየጠየቁት መጠን: <b>${amount} ETB</b>`);
        this.userState.delete(chatId);
        return;
      }

      const after = Math.round((before - amount) * 100) / 100;
      await client.query("UPDATE wallets SET main_balance=$1 WHERE user_id=$2", [after, user.id]);

      await client.query(
        `INSERT INTO transactions (user_id, type, wallet, amount, balance_before, balance_after, status, method, reference, provider)
         VALUES ($1, 'withdrawal', 'main', $2, $3, $4, 'pending', $5, $6, $7)`,
        [user.id, -amount, before, after, method, cleanAccount, method]
      );
      await client.query("COMMIT");

      this.userState.delete(chatId);

      const text = `✅ <b>የገንዘብ ማውጣት ጥያቄዎ በተሳካ ሁኔታ ተመዝግቧል!</b>\n\n` +
        `💰 የወጣ መጠን: <b>${amount} ETB</b>\n` +
        `💳 ዘዴ: <b>${method}</b>\n` +
        `📞 ተቀባይ ቁጥር: <b>${cleanAccount}</b>\n` +
        `💵 አዲሱ ቀሪ ሂሳብ: <b>${after.toFixed(2)} ETB</b>\n` +
        `📋 ሁኔታ: <b>በመጠባበቅ ላይ (Pending)</b>\n\n` +
        `⏳ <i>አድሚን ጥያቄውን አይቶ ገንዘቡን በ ${method} በደቂቃዎች ውስጥ ይልክልዎታል!</i>`;

      await this.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "💰 ቀሪ ሂሳብ (Balance)", callback_data: "cmd_balance" }],
            [{ text: "🎮 ጨዋታውን ይክፈቱ (Play)", callback_data: "cmd_play" }]
          ]
        }
      });
    } catch (e) {
      await client.query("ROLLBACK");
      console.error("[Telegram] Withdraw error:", e.message);
      await this.sendMessage(chatId, "⚠️ የገንዘብ ማውጣት ጥያቄውን ማከናወን አልተቻለም: " + e.message);
    } finally {
      client.release();
    }
  }

  // ==================== BALANCE ====================
  async cmdBalance(chatId, user) {
    if (!user) {
      await this.sendMessage(chatId, "⚠️ መጀመሪያ /start በማድረግ ይመዝገቡ።");
      return;
    }
    const bal = (await this.pool.query("SELECT main_balance, play_balance, vip_balance FROM wallets WHERE user_id = $1", [user.id])).rows[0];
    const playBal = Number(bal?.play_balance || 0).toFixed(2);
    const mainBal = Number(bal?.main_balance || 0).toFixed(2);
    const vipBal = Number(bal?.vip_balance || 0).toFixed(2);
    const playUrl = await this.getWebAppUrl(user);

    const text = `💰 <b>የእርስዎ የዋሌት መረጃ (Wallet Information)</b>\n\n` +
      "" +
      `🎮 <b>መጫወቻ ሂሳብ (Play Balance):</b> <b>${playBal} ETB</b>\n` +
      `💵 <b>ዋና ሂሳብ (Main / Winnings):</b> <b>${mainBal} ETB</b>\n` +
      `💎 <b>VIP ሂሳብ (VIP Room):</b> <b>${vipBal} ETB</b> (መነሻ 50 ETB)\n\n` +
      `ምን ማድረግ ይፈልጋሉ?`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🎮 ጨዋታውን ይክፈቱ (Play Now)", web_app: { url: playUrl } }
          ],
          [
            { text: "📥 ገቢ አድርግ (Deposit)", callback_data: "cmd_deposit" },
            { text: "📤 ወጪ አድርግ (Withdraw)", callback_data: "cmd_withdraw" }
          ],
          [
            { text: "🎟 ዋና ጨዋታ (10 ETB)", callback_data: "cmd_buy" },
            { text: "💎 VIP ክፍል (50 ETB)", callback_data: "cmd_vip" }
          ],
          [
            { text: "🔄 አድስ (Refresh)", callback_data: "cmd_balance" }
          ]
        ]
      }
    });
  }

  // ==================== MAIN GAME PROMPT & JOIN ====================
  async cmdJoinOrPlayPrompt(chatId, user) {
    const playUrl = await this.getWebAppUrl(user);
    let balance = 0;
    try {
      const balRow = (await this.pool.query("SELECT play_balance, main_balance FROM wallets WHERE user_id = $1", [user?.id || 0])).rows[0];
      balance = Number(balRow?.play_balance || 0) || Number(balRow?.main_balance || 0);
    } catch (e) {
      balance = Number(user?.play_balance || 0) || Number(user?.main_balance || 0);
    }

    if (balance < 10) {
      const text = `⚠️ <b>ጨዋታ ለመጀመር ቀሪ ሂሳብዎ ዝቅተኛ ነው!</b>\n\n` +
        "" +
        `💰 ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n` +
        `🎟 የመግቢያ ክፍያ: <b>10.00 ETB</b>\n\n` +
        `ትኬት ቆርጠው በሙሉ ዕድል ለመጫወት እባክዎ መጀመሪያ ሂሳብዎን ይሙሉ (Deposit ያድርጉ):`;
      await this.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "📥 አሁኑኑ Deposit አድርግ (10+ ETB)", callback_data: "dep_target:main" }],
            [{ text: "🎮 ጨዋታውን በ WebApp ክፈት", web_app: { url: playUrl } }]
          ]
        }
      });
      return;
    }

    const text = `🎉 <b>AB Bingo ለመጫወት ዝግጁ ነዎት!</b>\n\n` +
      "" +
      `💰 ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n` +
      `🎟 የመግቢያ ክፍያ: <b>10.00 ETB</b>\n\n` +
      `በ WebApp ውብ ገፅታ ለመጫወት ከታች ያለውን ይጫኑ ወይም እዚሁ ትኬት ይቁረጡ:`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "🎮 በ WebApp ክፈት (Open Game)", web_app: { url: playUrl } }],
          [
            { text: "🎟 እዚሁ ዋና ትኬት ቁረጥ (10 ETB)", callback_data: "cmd_buy" },
            { text: "📊 የጨዋታ ሁኔታ (Status)", callback_data: "cmd_status" }
          ],
          [
            { text: "💎 VIP ክፍል (50 ETB)", callback_data: "cmd_vip" }
          ]
        ]
      }
    });
  }

  // Join Main Game (10 ETB)
  async cmdJoinGame(chatId, user) {
    if (!user) {
      await this.sendMessage(chatId, "⚠️ እባክዎ መጀመሪያ /start በማለት አካውንትዎን ያግብሩ።");
      return;
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [390711]);

      let g = (await client.query("SELECT * FROM games WHERE status IN ('waiting', 'running') AND entry <= 20 ORDER BY id DESC LIMIT 1 FOR UPDATE")).rows[0];
      if (!g) {
        const createGame = await client.query("INSERT INTO games(name, entry) VALUES('Main Game', 10.00) RETURNING *");
        g = createGame.rows[0];
      }

      if (g.status !== "waiting") {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, "⚠️ ይህ ዙር አስቀድሞ ተጀምሯል! እባክዎ ጥቂት ሰከንዶች ቆይተው ቀጣዩ ዙር ሲጀምር ትኬት ይቁረጡ።");
        return;
      }

      // Check if user already joined
      const existingTicket = (await client.query("SELECT id FROM tickets WHERE game_id = $1 AND user_id = $2", [g.id, user.id])).rows[0];
      if (existingTicket) {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, "ℹ️ አስቀድመው ለዚህ ጨዋታ ትኬት ቆርጠዋል! ካርድዎን ለማየት <b>/card</b> ይጫኑ።");
        return;
      }

      // Check balance (prefer play_balance, fallback to main_balance)
      const walletRow = (await client.query("SELECT play_balance, main_balance FROM wallets WHERE user_id = $1 FOR UPDATE", [user.id])).rows[0];
      const entryFee = Number(g.entry || 10.00);
      const pBal = Number(walletRow?.play_balance || 0);
      const mBal = Number(walletRow?.main_balance || 0);
      const usePlay = pBal >= entryFee;
      const useMain = !usePlay && mBal >= entryFee;
      if (!walletRow || (!usePlay && !useMain)) {
        await client.query("ROLLBACK");
        await this.sendMessage(
          chatId,
          `❌ <b>ቀሪ ሂሳብዎ በቂ አይደለም!</b>\nየመግቢያ ክፍያ: <b>${entryFee.toFixed(2)} ETB</b>\nየእርስዎ መጫወቻ ሂሳብ: <b>${pBal.toFixed(2)} ETB</b>\n\nእባክዎ መጀመሪያ ሂሳብዎን ይሙሉ:`,
          {
            reply_markup: {
              inline_keyboard: [[{ text: "📥 ሂሳብ ገቢ አድርግ (Deposit)", callback_data: "dep_target:main" }]]
            }
          }
        );
        return;
      }

      // Deduct entry
      const targetCol = usePlay ? "play_balance" : "main_balance";
      const targetWalletName = usePlay ? "play" : "main";
      const prevBal = usePlay ? pBal : mBal;
      const newBal = Math.round((prevBal - entryFee) * 100) / 100;
      await client.query(`UPDATE wallets SET ${targetCol} = $1 WHERE user_id = $2`, [newBal, user.id]);
      await client.query(
        "INSERT INTO transactions (user_id, type, wallet, amount, balance_before, balance_after, status, method, reference) VALUES ($1, 'game_entry', $2, $3, $4, $5, 'completed', 'telegram', $6)",
        [user.id, targetWalletName, -entryFee, prevBal, newBal, "Main Game #" + g.id]
      );

      // Generate authentic 75-ball standard ticket
      const ticketNumbers = this.generateRandomTicket();
      await client.query(
        "INSERT INTO tickets (game_id, user_id, numbers) VALUES ($1, $2, $3)",
        [g.id, user.id, JSON.stringify(ticketNumbers)]
      );

      // Count players & update prize pool
      const pCount = (await client.query("SELECT COUNT(*)::int AS count FROM tickets WHERE game_id = $1", [g.id])).rows[0].count;
      const feePer = pCount >= 3 ? 2 : 0;
      const prizePool = pCount * (entryFee - feePer);

      if (pCount >= 1) {
        await client.query("UPDATE games SET status = 'running', prize_pool = $1, platform_fee = $2 WHERE id = $3", [prizePool, pCount * feePer, g.id]);
        g.status = "running";
      } else {
        await client.query("UPDATE games SET prize_pool = $1, platform_fee = $2 WHERE id = $3", [prizePool, pCount * feePer, g.id]);
      }

      await client.query("COMMIT");

      // Format card preview
      const cardGrid = this.formatCardGrid(ticketNumbers, []);
      const playUrl = await this.getWebAppUrl(user);

      await this.sendMessage(
        chatId,
        `🎟 <b>ትኬትዎ በተሳካ ሁኔታ ተቆርጧል!</b>\n\n` +
        "" +
        `🏷 ጨዋታ: <b>#${g.id} (Main Game)</b>\n` +
        `🎟 የመግቢያ ክፍያ: <b>${entryFee.toFixed(2)} ETB</b>\n` +
        `🏆 የሽልማት ፈንድ: <b>${prizePool.toFixed(2)} ETB</b>\n\n` +
        `<b>የእርስዎ 75-Ball የቢንጎ ካርድ:</b>\n<pre>${cardGrid}</pre>\n\n` +
        `ቁጥሮች በየ 5 ሰከንዱ ይወጣሉ። 5 ቁጥሮች በአግድም፣ በቁም ወይም በሰያፍ ሲሞሉ ወዲያውኑ <b>/bingo</b> ይበሉ!`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "🏆 BINGO! (አሸንፌያለሁ)", callback_data: "cmd_claim" }],
              [{ text: "🎮 የቀጥታ ጨዋታውን ክፈት (Open Live)", web_app: { url: playUrl } }],
              [
                { text: "🎴 ካርድ አድስ (My Card)", callback_data: "cmd_card" },
                { text: "📊 የጨዋታ ሁኔታ", callback_data: "cmd_status" }
              ]
            ]
          }
        }
      );

      if (this.io) {
        this.io.to("game:" + g.id).emit("update", {
          ...g,
          players: pCount,
          prize_pool: prizePool
        });
      }

      if (!chatId.toString().includes("-")) {
        await this.broadcastToGroup(`🎟 አዲስ ተጫዋች ጨዋታ #${g.id}ን ተቀላቅሏል! (ተጫዋቾች: ${pCount})`);
      }

    } catch (e) {
      await client.query("ROLLBACK");
      console.error("[Telegram] Join error:", e);
      await this.sendMessage(chatId, "⚠️ ጨዋታውን መቀላቀል አልተቻለም: " + e.message);
    } finally {
      client.release();
    }
  }

  // ==================== VIP ROOM (50 ETB) ====================
  async cmdVIPRoom(chatId, user) {
    const playUrl = await this.getWebAppUrl(user, "vip");
    let vipBalance = 0;
    let mainBalance = 0;
    try {
      const row = (await this.pool.query("SELECT main_balance, vip_balance FROM wallets WHERE user_id = $1", [user?.id || 0])).rows[0];
      vipBalance = Number(row?.vip_balance || 0);
      mainBalance = Number(row?.main_balance || 0);
    } catch (e) {}

    const text = `💎 <b>VIP ክፍል (VIP Bingo Room)</b>\n\n` +
      `🔥 <b>ከፍተኛ ዕድል • 50 ETB ውርድ • ከፍተኛ ሽልማት</b>\n` +
      `🎴 ለየት ያለ ፈጣን ጨዋታ ለልዩ VIP አባላት\n\n` +
      `💰 <b>የእርስዎ VIP ሂሳብ:</b> <b>${vipBalance.toFixed(2)} ETB</b>\n` +
      `💵 <b>የእርስዎ ዋና ሂሳብ:</b> <b>${mainBalance.toFixed(2)} ETB</b>\n\n` +
      `አሁኑኑ ይግቡ ወይም ሂሳብዎን ይሙሉ:`;

    const buttons = [];

    if (vipBalance >= 50) {
      buttons.push([{ text: "🎟 የ VIP ትኬት ቁረጥ (50 ETB)", callback_data: "cmd_buy_vip" }]);
    } else if (mainBalance >= 50) {
      buttons.push([{ text: "🔄 ከዋና ሂሳብ 50 ETB ወደ VIP አዛውር", callback_data: "cmd_transfer_vip" }]);
    }

    buttons.push([
      { text: "💎 VIP ክፍል በ WebApp ክፈት", web_app: { url: playUrl } }
    ]);
    buttons.push([
      { text: "📥 ወደ VIP ሂሳብ አስገባ (Deposit 50+)", callback_data: "dep_target:vip" },
      { text: "⬅️ ተመለስ", callback_data: "cmd_cancel" }
    ]);

    await this.sendMessage(chatId, text, {
      reply_markup: { inline_keyboard: buttons }
    });
  }

  // Transfer 50 ETB from Main to VIP
  async cmdTransferMainToVip(chatId, user) {
    if (!user) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const row = (await client.query("SELECT main_balance, vip_balance FROM wallets WHERE user_id=$1 FOR UPDATE", [user.id])).rows[0];
      const main = Number(row?.main_balance || 0);
      const vip = Number(row?.vip_balance || 0);

      if (main < 50) {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, `⚠️ በዋና ዋሌትዎ ውስጥ በቂ ሂሳብ የለም (ዝቅተኛ 50 ETB ያስፈልጋል፤ የእርስዎ: ${main.toFixed(2)} ETB)። እባክዎ ገቢ ያድርጉ:`, {
          reply_markup: { inline_keyboard: [[{ text: "📥 ገቢ አድርግ (Deposit)", callback_data: "dep_target:vip" }]] }
        });
        return;
      }

      const newMain = Math.round((main - 50) * 100) / 100;
      const newVip = Math.round((vip + 50) * 100) / 100;

      await client.query("UPDATE wallets SET main_balance=$1, vip_balance=$2 WHERE user_id=$3", [newMain, newVip, user.id]);
      await client.query("COMMIT");

      await this.sendMessage(
        chatId,
        `✅ <b>50 ETB ከዋና ሂሳብዎ ወደ VIP ሂሳብዎ በተሳካ ሁኔታ ተዛውሯል!</b>\n\n` +
        `💎 አዲሱ VIP ሂሳብ: <b>${newVip.toFixed(2)} ETB</b>\n` +
        `💵 አዲሱ ዋና ሂሳብ: <b>${newMain.toFixed(2)} ETB</b>\n\n` +
        `አሁን የ VIP ጨዋታውን መጫወት ይችላሉ:`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "🎟 የ VIP ትኬት ቁረጥ (50 ETB)", callback_data: "cmd_buy_vip" }],
              [{ text: "💎 VIP ክፍል በ WebApp ክፈት", callback_data: "cmd_vip" }]
            ]
          }
        }
      );
    } catch (e) {
      await client.query("ROLLBACK");
      await this.sendMessage(chatId, "⚠️ ማዘዋወር አልተቻለም: " + e.message);
    } finally {
      client.release();
    }
  }

  // Join VIP Game (50 ETB)
  async cmdJoinVipGame(chatId, user) {
    if (!user) {
      await this.sendMessage(chatId, "⚠️ እባክዎ መጀመሪያ /start በማለት አካውንትዎን ያግብሩ።");
      return;
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [390712]);

      let g = (await client.query("SELECT * FROM games WHERE status IN ('waiting', 'running') AND entry >= 50 ORDER BY id DESC LIMIT 1 FOR UPDATE")).rows[0];
      if (!g) {
        const createGame = await client.query("INSERT INTO games(name, entry) VALUES('VIP Game', 50.00) RETURNING *");
        g = createGame.rows[0];
      }

      if (g.status !== "waiting") {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, "⚠️ ይህ የ VIP ዙር አስቀድሞ ተጀምሯል! እባክዎ ቀጣዩ ዙር ሲጀምር ይጠብቁ።");
        return;
      }

      // Check if user already joined
      const existingTicket = (await client.query("SELECT id FROM tickets WHERE game_id = $1 AND user_id = $2", [g.id, user.id])).rows[0];
      if (existingTicket) {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, "ℹ️ አስቀድመው ለዚህ VIP ጨዋታ ትኬት ቆርጠዋል! ካርድዎን ለማየት <b>/card</b> ይጫኑ።");
        return;
      }

      // Check balance: prefer VIP balance, fallback to main balance
      const walletRow = (await client.query("SELECT main_balance, vip_balance FROM wallets WHERE user_id = $1 FOR UPDATE", [user.id])).rows[0];
      const vipBal = Number(walletRow?.vip_balance || 0);
      const mainBal = Number(walletRow?.main_balance || 0);
      const entryFee = Number(g.entry || 50.00);

      let usedWallet = "vip";
      if (vipBal >= entryFee) {
        usedWallet = "vip";
        const newVip = Math.round((vipBal - entryFee) * 100) / 100;
        await client.query("UPDATE wallets SET vip_balance = $1 WHERE user_id = $2", [newVip, user.id]);
      } else if (mainBal >= entryFee) {
        usedWallet = "main";
        const newMain = Math.round((mainBal - entryFee) * 100) / 100;
        await client.query("UPDATE wallets SET main_balance = $1 WHERE user_id = $2", [newMain, user.id]);
      } else {
        await client.query("ROLLBACK");
        await this.sendMessage(
          chatId,
          `❌ <b>ቀሪ ሂሳብዎ በቂ አይደለም!</b>\nየ VIP መግቢያ ክፍያ: <b>50.00 ETB</b>\nየእርስዎ VIP ሂሳብ: <b>${vipBal.toFixed(2)} ETB</b>\nየእርስዎ ዋና ሂሳብ: <b>${mainBal.toFixed(2)} ETB</b>\n\nእባክዎ መጀመሪያ ገቢ ያድርጉ:`,
          {
            reply_markup: {
              inline_keyboard: [[{ text: "📥 ወደ VIP ገቢ አድርግ (50+ ETB)", callback_data: "dep_target:vip" }]]
            }
          }
        );
        return;
      }

      await client.query(
        "INSERT INTO transactions (user_id, type, wallet, amount, status, method, reference) VALUES ($1, 'game_entry', $2, $3, 'completed', 'telegram', $4)",
        [user.id, usedWallet, -entryFee, "VIP Game #" + g.id]
      );

      // Generate authentic 75-ball standard ticket
      const ticketNumbers = this.generateRandomTicket();
      await client.query(
        "INSERT INTO tickets (game_id, user_id, numbers) VALUES ($1, $2, $3)",
        [g.id, user.id, JSON.stringify(ticketNumbers)]
      );

      const pCount = (await client.query("SELECT COUNT(*)::int AS count FROM tickets WHERE game_id = $1", [g.id])).rows[0].count;
      const feePer = pCount > 3 ? 5 : 0;
      const prizePool = pCount * (entryFee - feePer);

      if (pCount >= 1) {
        await client.query("UPDATE games SET status = 'running', prize_pool = $1, platform_fee = $2 WHERE id = $3", [prizePool, pCount * feePer, g.id]);
        g.status = "running";
      } else {
        await client.query("UPDATE games SET prize_pool = $1, platform_fee = $2 WHERE id = $3", [prizePool, pCount * feePer, g.id]);
      }

      await client.query("COMMIT");

      const cardGrid = this.formatCardGrid(ticketNumbers, []);
      const playUrl = await this.getWebAppUrl(user, "vip");

      await this.sendMessage(
        chatId,
        `💎 <b>የ VIP ትኬትዎ በተሳካ ሁኔታ ተቆርጧል!</b>\n\n` +
        "" +
        `🏷 ጨዋታ: <b>#${g.id} (VIP Game)</b>\n` +
        `🎟 የመግቢያ ክፍያ: <b>${entryFee.toFixed(2)} ETB</b> (ከተቀነሰበት: ${usedWallet === "vip" ? "VIP ዋሌት" : "ዋና ዋሌት"})\n` +
        `🏆 የሽልማት ፈንድ: <b>${prizePool.toFixed(2)} ETB</b>\n\n` +
        `<b>የእርስዎ VIP ቢንጎ ካርድ:</b>\n<pre>${cardGrid}</pre>\n\n` +
        `መስመር ሲሞሉ ወዲያውኑ <b>/bingo</b> ይበሉ!`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "🏆 BINGO! (አሸንፌያለሁ)", callback_data: "cmd_claim" }],
              [{ text: "💎 የቀጥታ VIP ጨዋታውን ክፈት", web_app: { url: playUrl } }],
              [
                { text: "🎴 ካርድ አድስ (My Card)", callback_data: "cmd_card" },
                { text: "📊 የጨዋታ ሁኔታ", callback_data: "cmd_status" }
              ]
            ]
          }
        }
      );

      if (this.io) {
        this.io.to("game:" + g.id).emit("update", {
          ...g,
          players: pCount,
          prize_pool: prizePool
        });
      }

      await this.broadcastToGroup(`💎 አዲስ ተጫዋች VIP ጨዋታ #${g.id}ን ተቀላቅሏል! (ተጫዋቾች: ${pCount})`);

    } catch (e) {
      await client.query("ROLLBACK");
      console.error("[Telegram] Join VIP error:", e);
      await this.sendMessage(chatId, "⚠️ የ VIP ጨዋታውን መቀላቀል አልተቻለም: " + e.message);
    } finally {
      client.release();
    }
  }

  // ==================== REFERRAL & PROMOTER ====================
  async cmdReferralInfo(chatId, user) {
    const botUrl = `https://t.me/${this.botUsername}?start=ref_${user?.id || ""}`;
    const text = `🔗 <b>ጋብዝ & አግኝ (Refer & Earn)</b>\n\n` +
      `ጓደኞችዎን ይጋብዙና ተጨማሪ ገቢ ያግኙ!\n\n` +
      `የእርስዎ መጋበዣ ሊንክ:\n<code>${botUrl}</code>\n\n` +
      `ጓደኛዎ በዚህ ሊንክ ተመዝግቦ ሲጫወት ኮሚሽን ያገኛሉ!`;

    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(botUrl)}&text=${encodeURIComponent("በ AB BINGO ተጫውተው በቅጽበት ያሸንፉ! በ 10 ብር ጀምረው አሁኑኑ ይቀላቀሉ!")}`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "📤 ሊንኩን ለጓደኛ አጋራ (Share Link)", url: shareUrl }],
          [{ text: "⬅️ ተመለስ", callback_data: "cmd_cancel" }]
        ]
      }
    });
  }

  async cmdPromoterInfo(chatId, user) {
    const text = `⭐ <b>Special Promoter ፕሮግራም</b>\n\n` +
      `የ AB Bingo ልዩ ፕሮሞተር በመሆን በየቀኑ ከፍተኛ ገቢ ማግኘት ይችላሉ!\n\n` +
      `📌 <b>ጥቅሞች:</b>\n` +
      `• ለሚያመጧቸው ተጫዋቾች በየጨዋታው ቋሚ ኮሚሽን\n` +
      `• ፈጣን የቀን ክፍያ በ TeleBirr ወይም CBE\n` +
      `• የተለየ የአድሚን እገዛ\n\n` +
      `ለበለጠ መረጃ እና ምዝገባ የአድሚን ስልክ: <b>0919307468</b> / <b>0951666750</b> ያነጋግሩ።`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: "🆘 አድሚን አነጋግር (Contact Admin)", callback_data: "cmd_support" }],
          [{ text: "⬅️ ተመለስ", callback_data: "cmd_cancel" }]
        ]
      }
    });
  }

  // ==================== RULES & SUPPORT ====================
  async cmdRules(chatId) {
    const text = `📜 <b>የቢንጎ ጨዋታ ህጎች እና ደንቦች</b>\n\n` +
      `1️⃣ <b>የጨዋታ አይነቶች:</b>\n` +
      `• <b>ዋና ጨዋታ:</b> የመግቢያ ክፍያ 10 ETB\n` +
      `• <b>VIP ክፍል:</b> የመግቢያ ክፍያ 50 ETB\n\n` +
      `2️⃣ <b>የካርድ አወቃቀር:</b>\n` +
      `እያንዳንዱ ካርድ 5x5 የቢንጎ ሰንጠረዥ ይዞ B-I-N-G-O በሆኑ 5 ዓምዶች የተከፋፈሉ 25 ቁጥሮችን ይዟል።\n\n` +
      `3️⃣ <b>ቁጥሮች መጠራት:</b>\n` +
      `ሲስተሙ ከ 1 እስከ 75 ያሉ ቁጥሮችን በየ 5 ሰከንዱ በራስ-ሰር ይጠራል።\n\n` +
      `4️⃣ <b>አሸናፊነት (BINGO):</b>\n` +
      `በካርድዎ ላይ 5 ቁጥሮች በአግድም፣ በቁም ወይም በሰያፍ የሞላ የመጀመሪያው ተጫዋች አሸናፊ ይሆናል። መስመር ሲሞላ ወዲያውኑ <b>/bingo</b> ይበሉ!\n\n` +
      `5️⃣ <b>ሽልማት:</b>\n` +
      `የተሸለሙት ገንዘብ በቀጥታ ወደ ዋሌትዎ ይገባል፤ ወዲያውኑ ወጪ ማድረግ ወይም መጫወት ይችላሉ።`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🎟 ዋና ጨዋታ ጀምር (10 ETB)", callback_data: "cmd_buy" },
            { text: "💎 VIP ክፍል (50 ETB)", callback_data: "cmd_vip" }
          ],
          [{ text: "📥 ሂሳብ ገቢ አድርግ (Deposit)", callback_data: "cmd_deposit" }]
        ]
      }
    });
  }

  async cmdSupport(chatId) {
    this.userState.set(chatId, { step: "support" });
    const text = `🆘 <b>AB Bingo የደንበኞች ድጋፍ (Support)</b>\n\n` +
      `👤 <b>Admin 1:</b> adissu (<code>0919307468</code>)\n` +
      `👤 <b>Admin 2:</b> abirham (<code>0951666750</code>)\n\n` +
      `👇 <b>ወይም እዚሁ ይጻፉ:</b>\n` +
      `ጥያቄዎን ወይም አስተያየትዎን እዚህ ጽፈው ይላኩ፣ በቀጥታ ለአድሚን ይደርሳል።`;

    await this.sendMessage(chatId, text, {
      reply_markup: {
        force_reply: true,
        input_field_placeholder: "መልእክትዎን እዚህ ይጻፉ..."
      }
    });
  }

  async cmdLanguage(chatId, user) {
    const text = `🌐 <b>Change Language / ቋንቋ ይምረጡ</b>\n\nእባክዎ የሚፈልጉትን ቋንቋ ይምረጡ / Please choose your language:`;
    await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: "🇪🇹 አማርኛ (Amharic)", callback_data: "lang_am" },
            { text: "🇬🇧 English", callback_data: "lang_en" }
          ],
          [{ text: "⬅️ ተመለስ", callback_data: "cmd_cancel" }]
        ]
      }
    });
  }

  async cmdHelp(chatId, isGroup) {
    const text = `ℹ️ <b>የ AB BINGO ጨዋታ መመሪያዎች</b>\n\n` +
      `1️⃣ <b>ገንዘብ ማስገባት:</b> <b>/deposit</b> በማለት ለዋና ጨዋታ ከ 10 ብር ጀምሮ ወይም ለ VIP ከ 50 ብር ጀምሮ ይሙሉ!\n` +
      `2️⃣ <b>ትኬት መቁረጥ:</b> <b>/play</b> ወይም <b>/buy</b> ሲሉ ከሂሳብዎ 10 ETB ተቀንሶ 5x5 የቢንጎ ካርድ ይሰጥዎታል።\n` +
      `3️⃣ <b>VIP ክፍል:</b> <b>/vip</b> በማለት በ 50 ETB ከፍተኛ ሽልማት ባለው ክፍል ይጫወቱ!\n` +
      `4️⃣ <b>ቁጥሮች መጠራት:</b> ሲስተሙ በየ 5 ሰከንዱ አዳዲስ ቁጥሮችን ይጠራል፤ እዚህ ግሩፕ ላይ በቅጽበት ይለጠፋሉ።\n` +
      `5️⃣ <b>ቢንጎ ማሸነፍ:</b> በካርድዎ ላይ 5 ቁጥሮች በአግድም፣ በቁም ወይም በሰያፍ ሲሞሉ ወዲያውኑ <b>/bingo</b> ይበሉ!\n` +
      `6️⃣ <b>ወጪ ማድረግ:</b> <b>/withdraw</b> በማለት ያሸነፉትን ገንዘብ ወደ TeleBirr ወይም CBE Birr ያውጡ!`;

    await this.sendMessage(chatId, text);
  }

  async cmdCancel(chatId) {
    this.userState.delete(chatId);
    const text = `❌ <b>ተሰርዟል (Cancelled)</b>\n\nወደ ዋናው ሜኑ ተመልሰዋል።`;
    await this.sendMessage(chatId, text, { reply_markup: this.getMainKeyboard() });
  }

  // ==================== TEXT MESSAGE ROUTER ====================
  async handleTextMessage(msg) {
    const chatId = msg.chat.id;
    const text = (msg.text || "").trim();
    const from = msg.from;
    const user = await this.getOrCreateTelegramUser(from);
    const state = this.userState.get(chatId);
    const norm = text.toLowerCase();

    // Support state
    if (state?.step === "support") {
      this.userState.delete(chatId);
      await this.sendMessage(
        chatId,
        `✅ <b>መልእክትዎ ለአድሚን ደርሷል!</b>\nመልእክት: "<i>${text.slice(0, 100)}</i>"\n\nበቅርቡ ምላሽ ይሰጥዎታል። እናመሰግናለን!`,
        { reply_markup: this.getMainKeyboard() }
      );
      if (false && this.groupId) {
        this.broadcastToGroup(`🆘 <b>የእርዳታ ጥያቄ (ከ @${from.username || from.first_name || chatId}):</b>\n"${text}"`).catch(()=>{});
      }
      return;
    }

    // Cancel checks
    if (norm.includes("አቋርጥ") || norm === "cancel" || norm.includes("ተሰርዟል")) {
      await this.cmdCancel(chatId);
      return;
    }

    // Language
    if (norm.includes("language") || norm.includes("ቋንቋ") || norm === "english" || norm === "አማርኛ") {
      await this.cmdLanguage(chatId, user);
      return;
    }

    // Ongoing State handling: deposit_amount
    if (state?.step === "deposit_amount") {
      const match = text.match(/([0-9]+(?:\.[0-9]{1,2})?)/);
      const amount = match ? Number(match[1]) : 0;
      const target = state?.target || "🎮 ዋና ጨዋታ";
      const isVip = target.includes("VIP");
      const minDeposit = isVip ? 50 : 10;

      if (amount < minDeposit || isNaN(amount)) {
        await this.sendMessage(chatId, `⚠️ <b>ዝቅተኛው የ${isVip ? "VIP ክፍል" : "ዋናው ጨዋታ"} ገቢ መጠን ${minDeposit} ETB ነው።</b>\nእባክዎ ከ ${minDeposit} ETB ጀምሮ ያስገቡ:`, {
          reply_markup: {
            inline_keyboard: [[{ text: "❌ አቋርጥ", callback_data: "cmd_cancel" }]]
          }
        });
        return;
      }
      await this.cmdDepositStep3_Method(chatId, target, amount);
      return;
    }

    // Ongoing State handling: deposit_method
    if (state?.step === "deposit_method") {
      const method = norm.includes("cbe") ? "CBE Birr" :
                     (norm.includes("mpesa") || norm.includes("pesa")) ? "MPesa" :
                     (norm.includes("ebirr") || norm.includes("e-birr")) ? "E-Birr" : "TeleBirr";
      await this.cmdDepositStep4_Instruction(chatId, user, method);
      return;
    }

    // Ongoing State handling: deposit_confirm
    if (state?.step === "deposit_confirm" || text === "1") {
      await this.cmdDepositComplete(chatId, user, text);
      return;
    }

    // Direct Receipt SMS or TxID paste detection:
    // When a player transfers Birr and pastes the confirmation SMS or TxID at any time:
    const receiptCandidate = this.parseReceipt(text);
    const hasReceiptKeywords = /telebirr|cbe|mpesa|ebirr|የግብይት|አስተላልፈዋል|transferred|transaction\s*(?:id|no|num)?|txnid|txn\s*id|tx\s*id|txt\s*id|ft[0-9a-z]{8,}|[a-z]{2}[0-9a-z]{8}/i.test(text);
    if (receiptCandidate?.txnId || hasReceiptKeywords) {
      await this.cmdDepositComplete(chatId, user, text, receiptCandidate);
      return;
    }

    // Ongoing State handling: withdraw_amount
    if (state?.step === "withdraw_amount") {
      const match = text.match(/([0-9]+(?:\.[0-9]{1,2})?)/);
      const amount = match ? Number(match[1]) : 0;
      const maxBal = state?.maxBalance || 0;

      if (amount < 100 || isNaN(amount)) {
        await this.sendMessage(chatId, "⚠️ <b>አነስተኛው የማውጫ መጠን 100 ETB ነው።</b> እባክዎ ከ 100 ETB ጀምሮ ያስገቡ:", {
          reply_markup: { inline_keyboard: [[{ text: "❌ አቋርጥ", callback_data: "cmd_cancel" }]] }
        });
        return;
      }
      if (amount > maxBal) {
        await this.sendMessage(chatId, `⚠️ <b>በቂ ቀሪ ሂሳብ የለዎትም!</b> የአሁኑ ቀሪ ሂሳብዎ: <b>${maxBal.toFixed(2)} ETB</b> ነው።`, {
          reply_markup: { inline_keyboard: [[{ text: "❌ አቋርጥ", callback_data: "cmd_cancel" }]] }
        });
        return;
      }
      await this.cmdWithdrawStep3_AccountPrompt(chatId, user, state.withdrawMethod || "TeleBirr", amount);
      return;
    }

    // Ongoing State handling: withdraw_account
    if (state?.step === "withdraw_account") {
      await this.cmdWithdrawComplete(chatId, user, text);
      return;
    }

    // Main Keyboard clicks & text commands
    if (norm.includes("ገቢ") || norm.includes("deposit") || norm.includes("ማስገባት")) {
      await this.cmdDepositStep1(chatId, user);
      return;
    }

    if (norm.includes("ወጪ") || norm.includes("withdraw") || norm.includes("ማውጣት")) {
      await this.cmdWithdrawStep1(chatId, user);
      return;
    }

    if (norm.includes("ሂሳብ") || norm.includes("balance") || norm.includes("ዋሌት") || norm.includes("ቀሪ")) {
      await this.cmdBalance(chatId, user);
      return;
    }

    if (norm.includes("vip") || norm.includes("ቪአይፒ") || norm.includes("ቪ አይ ፒ")) {
      await this.cmdVIPRoom(chatId, user);
      return;
    }

    if (norm.includes("ትኬት") || norm.includes("ticket") || norm.includes("ቁረጥ")) {
      await this.cmdJoinGame(chatId, user);
      return;
    }

    if (norm.includes("ሁኔታ") || norm.includes("status")) {
      await this.cmdGameStatus(chatId);
      return;
    }

    if (norm.includes("ጋብዝ") || norm.includes("referral") || norm.includes("invite") || norm.includes("አጋር")) {
      await this.cmdReferralInfo(chatId, user);
      return;
    }

    if (norm.includes("promoter") || norm.includes("ፕሮሞተር")) {
      await this.cmdPromoterInfo(chatId, user);
      return;
    }

    if (norm.includes("እርዳታ") || norm.includes("ድጋፍ") || norm.includes("support") || norm.includes("help") || norm.includes("contact")) {
      await this.cmdSupport(chatId);
      return;
    }

    if (norm.includes("ደንቦች") || norm.includes("ህግ") || norm.includes("rules") || norm.includes("rule")) {
      await this.cmdRules(chatId);
      return;
    }

    if (norm === "start" || norm === "/start" || norm.includes("ጀምር") || norm.includes("ይክፈቱ") || norm.includes("play")) {
      await this.cmdStart(chatId, from, user, msg.chat.type === "group" || msg.chat.type === "supergroup");
      return;
    }

    if (norm.includes("bingo") || norm.includes("ቢንጎ") || norm.includes("claim") || norm.includes("አሸነፍኩ")) {
      await this.cmdClaimBingo(chatId, user);
      return;
    }

    if (norm.includes("card") || norm.includes("ካርድ") || norm.includes("ካርዴ")) {
      await this.cmdMyCard(chatId, user);
      return;
    }

    // Standalone number typed (shortcut for deposit)
    const standaloneNum = text.match(/^([0-9]{2,5})$/);
    if (standaloneNum) {
      const amt = Number(standaloneNum[1]);
      if (amt >= 10) {
        await this.cmdDepositStep3_Method(chatId, amt >= 50 ? "🎮 ዋና ጨዋታ" : "🎮 ዋና ጨዋታ", amt);
        return;
      }
    }

    // Default Fallback
    await this.sendMessage(
      chatId,
      `👋 <b>እንደምን አደሩ/ዋሉ ${user ? user.name : "ተጫዋች"}!</b>\n\nከታች ያሉትን ቁልፎች በመጠቀም መጫወት፣ ሂሳብ መሙላት ወይም ወጪ ማድረግ ይችላሉ:`,
      { reply_markup: this.getMainKeyboard() }
    );
  }

  // ==================== USER MANAGEMENT ====================
  async getOrCreateTelegramUser(tgUser) {
    if (!tgUser) return null;
    const tgId = tgUser.id;
    const tgUsername = tgUser.username || "";
    const name = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ") || `TG_${tgId}`;

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query(
        "SELECT u.*, w.main_balance, w.play_balance, w.vip_balance FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.telegram_id = $1",
        [tgId]
      );
      if (res.rows.length) {
        const u = res.rows[0];
        if (u.phone === "0951666750") {
          u.role = "OWNER";
        } else if (String(tgId) === "6110967349" || u.phone === "TG6110967349" || u.id === 17 || u.name === "TA") {
          u.role = "PLAYER";
          client.query("UPDATE users SET role = 'PLAYER' WHERE id = $1", [u.id]).catch(() => {});
        }
        await client.query("COMMIT");
        return u;
      }

      const placeholderPhone = `TG${tgId}`;
      const existingByPhone = await client.query("SELECT id FROM users WHERE phone = $1", [placeholderPhone]);
      if (existingByPhone.rows.length) {
        await client.query(
          "UPDATE users SET telegram_id = $1, telegram_username = $2 WHERE id = $3",
          [tgId, tgUsername, existingByPhone.rows[0].id]
        );
        const updated = await client.query(
          "SELECT u.*, w.main_balance, w.play_balance, w.vip_balance FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.id = $1",
          [existingByPhone.rows[0].id]
        );
        const u = updated.rows[0];
        if (u.phone === "0951666750") {
          u.role = "OWNER";
        } else if (String(tgId) === "6110967349" || u.phone === "TG6110967349" || u.id === 17 || u.name === "TA") {
          u.role = "PLAYER";
          client.query("UPDATE users SET role = 'PLAYER' WHERE id = $1", [u.id]).catch(() => {});
        }
        await client.query("COMMIT");
        return u;
      }

      const isOwner = placeholderPhone === "0951666750";
      const initialRole = isOwner ? "OWNER" : "PLAYER";
      const dummyPassword = crypto.randomBytes(16).toString("hex");
      const insertUser = await client.query(
        "INSERT INTO users (name, phone, password_hash, role, telegram_id, telegram_username) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
        [name, placeholderPhone, dummyPassword, initialRole, tgId, tgUsername]
      );
      const newUser = insertUser.rows[0];
      await client.query(
        "INSERT INTO wallets (user_id, main_balance, play_balance, vip_balance) VALUES ($1, 0.00, 0.00, 0.00) ON CONFLICT (user_id) DO NOTHING",
        [newUser.id]
      );
      await client.query("COMMIT");
      newUser.main_balance = "0.00";
      newUser.play_balance = "0.00";
      newUser.vip_balance = "0.00";
      return newUser;
    } catch (e) {
      await client.query("ROLLBACK");
      console.error("[Telegram] Error in getOrCreateTelegramUser:", e.message);
      return null;
    } finally {
      client.release();
    }
  }

  // ==================== GAME STATUS & CARDS ====================
  async cmdGameStatus(chatId) {
    try {
      const g = (await this.pool.query(
        "SELECT * FROM games WHERE status IN ('waiting', 'running') ORDER BY id DESC LIMIT 1"
      )).rows[0];

      if (!g) {
        await this.sendMessage(chatId, "ℹ️ በአሁኑ ሰዓት ንቁ ጨዋታ የለም። አዲስ ጨዋታ በቅርቡ ይጀምራል!");
        return;
      }

      const pCount = (await this.pool.query("SELECT COUNT(*)::int AS count FROM tickets WHERE game_id = $1", [g.id])).rows[0].count;
      const called = g.called_numbers || [];
      const lastCalled = called.length > 0 ? called[called.length - 1] : "ገና አልተጠራም";

      const text = `🎲 <b>AB BINGO - የቀጥታ ጨዋታ ሁኔታ</b>\n\n` +
        `🏷 ጨዋታ: <b>#${g.id} (${g.name})</b>\n` +
        `📊 ሁኔታ: <b>${g.status === "running" ? "🟢 እየተካሄደ ያለ (Running)" : "🟡 በመጠባበቅ ላይ (Waiting for players)"}</b>\n` +
        `🎟 የመግቢያ ክፍያ: <b>${Number(g.entry).toFixed(2)} ETB</b>\n` +
        `🏆 የሽልማት ፈንድ: <b>${Number(g.prize_pool).toFixed(2)} ETB</b>\n` +
        `👥 ተጫዋቾች: <b>${pCount}</b>\n` +
        `🎱 የመጨረሻ የተጠራው ቁጥር: <b>${lastCalled}</b>\n` +
        `🔢 እስካሁን የተጠሩ ቁጥሮች ብዛት: <b>${called.length}/75</b>\n\n` +
        `ለመቀላቀል <b>/play</b> ይጫኑ ወይም ከታች ያለውን ይምረጡ:`;

      await this.sendMessage(chatId, text, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎟 ዋና ትኬት ቁረጥ (10 ETB)", callback_data: "cmd_buy" }],
            [{ text: "💎 VIP ክፍል (50 ETB)", callback_data: "cmd_vip" }]
          ]
        }
      });
    } catch (e) {
      await this.sendMessage(chatId, "⚠️ የጨዋታውን መረጃ ማግኘት አልተቻለም: " + e.message);
    }
  }

  async cmdMyCard(chatId, user) {
    if (!user) {
      await this.sendMessage(chatId, "⚠️ እባክዎ መጀመሪያ /start በማድረግ ይመዝገቡ።");
      return;
    }
    const playUrl = await this.getWebAppUrl(user);
    const g = (await this.pool.query("SELECT * FROM games WHERE status IN ('waiting', 'running') ORDER BY id DESC LIMIT 1")).rows[0];
    if (!g) {
      await this.sendMessage(chatId, "ℹ️ በአሁኑ ሰዓት ንቁ ጨዋታ የለም።");
      return;
    }
    const t = (await this.pool.query("SELECT numbers FROM tickets WHERE game_id = $1 AND user_id = $2", [g.id, user.id])).rows[0];
    if (!t) {
      await this.sendMessage(chatId, "ℹ️ ለጨዋታ #" + g.id + " ትኬት አልቆረጡም። ትኬት ለመቁረጥ <b>/buy</b> ይጫኑ።", {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎟 ትኬት ቁረጥ (10 ETB)", callback_data: "cmd_buy" }],
            [{ text: "🎮 በ WebApp ተጫወት", web_app: { url: playUrl } }],
            [{ text: "📥 ሂሳብ ገቢ አድርግ (Deposit)", callback_data: "cmd_deposit" }]
          ]
        }
      });
      return;
    }
    const called = g.called_numbers || [];
    const cardGrid = this.formatCardGrid(t.numbers, called);
    await this.sendMessage(
      chatId,
      `🎟 <b>የእርስዎ የቢንጎ ካርድ (ጨዋታ #${g.id})</b>\n\n` +
      `[ * ምልክት የተጠራውን ቁጥር ያመለክታል ]\n\n` +
      `<pre>${cardGrid}</pre>\n\n` +
      `የተጠሩ ቁጥሮች ብዛት: <b>${called.length}/75</b>\n` +
      `መስመር ከሞሉ <b>/bingo</b> በማለት ያሸንፉ!`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🏆 BINGO! (አሸንፌያለሁ)", callback_data: "cmd_claim" }],
            [{ text: "🎮 የቀጥታ ጨዋታውን ክፈት (Live View)", web_app: { url: playUrl } }],
            [
              { text: "🔄 ካርድ አድስ (Refresh)", callback_data: "cmd_card" },
              { text: "📊 የጨዋታ ሁኔታ", callback_data: "cmd_status" }
            ]
          ]
        }
      }
    );
  }

  async cmdClaimBingo(chatId, user) {
    if (!user) {
      await this.sendMessage(chatId, "⚠️ እባክዎ መጀመሪያ /start ያድርጉ።");
      return;
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const g = (await client.query("SELECT * FROM games WHERE status = 'running' ORDER BY id DESC LIMIT 1 FOR UPDATE")).rows[0];
      if (!g) {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, "⚠️ በአሁኑ ሰዓት እየተካሄደ ያለ ንቁ ጨዋታ የለም።");
        return;
      }
      const t = (await client.query("SELECT numbers FROM tickets WHERE game_id = $1 AND user_id = $2", [g.id, user.id])).rows[0];
      if (!t) {
        await client.query("ROLLBACK");
        await this.sendMessage(chatId, "❌ ለዚህ ጨዋታ ትኬት አልቆረጡም!");
        return;
      }

      const called = g.called_numbers || [];
      const hasWon = this.checkBingo(t.numbers, called);

      if (!hasWon) {
        await client.query("ROLLBACK");
        await this.sendMessage(
          chatId,
          `❌ <b>ቢንጎ አልሞላም (No Bingo yet)!</b>\n\nበካርድዎ ላይ 5 ቁጥሮች በአግድም፣ በቁም ወይም በሰያፍ እስኪጠሩ ድረስ ይጠብቁ።\nካርድዎን ለማየት <b>/card</b> ይጫኑ።`
        );
        return;
      }

      // User Won!
      const prize = Number(g.prize_pool);
      const isVip = Number(g.entry) >= 50;
      const targetWallet = isVip ? "vip" : "main";
      const wCol = isVip ? "vip_balance" : "main_balance";

      await client.query(
        "INSERT INTO winners (game_id, user_id, prize_amount, ticket_snapshot) VALUES ($1, $2, $3, $4)",
        [g.id, user.id, prize, JSON.stringify(t.numbers)]
      );

      const wallet = (await client.query(`SELECT ${wCol} FROM wallets WHERE user_id = $1 FOR UPDATE`, [user.id])).rows[0];
      const newBal = Math.round((Number(wallet[wCol]) + prize) * 100) / 100;
      await client.query(`UPDATE wallets SET ${wCol} = $1 WHERE user_id = $2`, [newBal, user.id]);
      await client.query(
        "INSERT INTO transactions (user_id, type, wallet, amount, balance_before, balance_after, status, method, reference) VALUES ($1, 'prize', $2, $3, $4, $5, 'completed', 'telegram', $6)",
        [user.id, targetWallet, prize, Number(wallet[wCol]), newBal, "Bingo Prize Game #" + g.id]
      );

      await client.query(
        "UPDATE games SET status = 'finished', winner_id = $1, winner_ticket = $2, finished_at = now() WHERE id = $3",
        [user.id, JSON.stringify(t.numbers), g.id]
      );

      await client.query("COMMIT");

      const winMsg = `🏆 <b>ቢንጎ (BINGO)! እንኳን ደስ አለዎት!</b>\n\n` +
        `👑 አሸናፊ: <b>ተጫዋች (Player)</b>\n` +
        `💰 የተሸለሙት መጠን: <b>${prize.toFixed(2)} ETB</b>\n` +
        `🏷 ጨዋታ ቁጥር: <b>#${g.id}</b>\n\n` +
        `ገንዘቡ በቀጥታ ወደ ዋሌትዎ ገብቷል!`;

      await this.sendMessage(chatId, winMsg);
      await this.broadcastToGroup(
        `🎉🏆 <b>ቢንጎ (BINGO)!</b> 🏆🎉\n\n` +
        `👤 አሸናፊ: <b>ተጫዋች (Player)</b>\n` +
        `💵 ሽልማት: <b>${prize.toFixed(2)} ETB</b>\n` +
        `🏷 ጨዋታ: <b>#${g.id}</b>\n\n` +
        `አዲስ ጨዋታ በቅርቡ ይጀምራል! ለመጫወት <b>/play</b> ይጫኑ።`
      );

      if (this.io) {
        this.io.to("game:" + g.id).emit("finished", {
          ...g,
          status: "finished",
          winner_id: user.id,
          winner_name: user.name,
          prize_amount: prize
        });
      }

    } catch (e) {
      await client.query("ROLLBACK");
      console.error("[Telegram] Claim error:", e);
      await this.sendMessage(chatId, "⚠️ ቢንጎ ማረጋገጥ አልተቻለም: " + e.message);
    } finally {
      client.release();
    }
  }

  async cmdLinkAccount(chatId, tgUser, phone, password) {
    if (!phone || !password) {
      await this.sendMessage(chatId, "ℹ️ የድረ-ገጽ አካውንትዎን ከቴሌግራም ጋር ለማገናኘት:\n<code>/link [ስልክ_ቁጥር] [የይለፍ_ቃል]</code>\nምሳሌ: <code>/link 0911000000 Pass@1234</code>");
      return;
    }
    const bcrypt = require("bcryptjs");
    try {
      const u = (await this.pool.query("SELECT * FROM users WHERE phone = $1", [phone])).rows[0];
      if (!u || !(await bcrypt.compare(password, u.password_hash))) {
        await this.sendMessage(chatId, "❌ የስልክ ቁጥር ወይም የይለፍ ቃል የተሳሳተ ነው!");
        return;
      }
      await this.pool.query("UPDATE users SET telegram_id = $1, telegram_username = $2 WHERE id = $3", [
        tgUser.telegram_id,
        tgUser.telegram_username,
        u.id
      ]);
      await this.sendMessage(chatId, `✅ <b>ተገናኝቷል!</b>\nየድረ-ገጽ አካውንትዎ (${u.name} - ${u.phone}) ከቴሌግራም ጋር በተሳካ ሁኔታ ተቆራኝቷል!`);
    } catch (e) {
      await this.sendMessage(chatId, "⚠️ ማገናኘት አልተቻለም: " + e.message);
    }
  }

  // ==================== BROADCAST HOOKS CALLED BY SERVER.JS ====================
  async notifyNumberCalled(gameId, number, calledNumbers) {
    if (!this.isSyncEnabled) return;
    const count = calledNumbers.length;
    const getLetter = (num) => num <= 15 ? "B" : num <= 30 ? "I" : num <= 45 ? "N" : num <= 60 ? "G" : "O";
    const letter = getLetter(number);

    if (count % 3 === 0 || count <= 5) {
      const lastThree = calledNumbers.slice(-3).reverse().map(n => `${getLetter(n)} ${n}`).join(", ");
      await this.broadcastToGroup(
        `🎱 <b>ቁጥር ተጠርቷል: [ ${letter} ${number} ]</b>\n` +
        `🔢 የቅርብ ቁጥሮች: ${lastThree}\n` +
        `📊 የተጠሩት ብዛት: ${count}/75\n` +
        `ካርድዎን ለማየት <b>/card</b> ፣ መስመር ከሞሉ <b>/bingo</b> ይበሉ!`
      );
    }
  }

  async notifyWinner(gameId, winnerName, prizeAmount, ticket) {
    if (!this.isSyncEnabled) return;
    await this.broadcastToGroup(
      `🏆🎉 <b>ቢንጎ (BINGO) አሸናፊ ተገኝቷል!</b> 🎉🏆\n\n` +
      `👑 አሸናፊ: <b>ተጫዋች (Player)</b>\n` +
      `💰 የተሸለመው: <b>${Number(prizeAmount).toFixed(2)} ETB</b>\n` +
      `🏷 ጨዋታ #: <b>${gameId}</b>\n\n` +
      `እንኳን ደስ አለዎት! ቀጣዩ ዙር በቅርቡ ይጀምራል!`
    );
  }

  async notifyGameStarted(gameId, entryFee, prizePool, playerCount) {
    if (!this.isSyncEnabled) return;
    await this.broadcastToGroup(
      `🎮 <b>አዲስ የቢንጎ ጨዋታ ጀመረ (Game #${gameId})!</b>\n\n` +
      `🎟 የመግቢያ ክፍያ: <b>${Number(entryFee).toFixed(2)} ETB</b>\n` +
      `🏆 የሽልማት ፈንድ: <b>${Number(prizePool).toFixed(2)} ETB</b>\n` +
      `👥 ተጫዋቾች: <b>${playerCount}</b>\n\n` +
      `ትኬት ለመቁረጥ <b>/play</b> ይጫኑ ወይም በድረ-ገጹ ይሳተፉ!`
    );
  }

  async notifyDepositPending(userId, userName, amount, method, reference, userPhone, transactionId, rawSms = "") {
    if (!this.token) return;
    try {
      const amtStr = Number(amount || 0).toFixed(2);
      const cleanSms = rawSms && rawSms !== reference ? rawSms.slice(0, 250) : "";
      const text = `🚨 <b>አዲስ የገቢ ጥያቄ (New Deposit Request) #${transactionId || ""}!</b>\n\n` +
        `👤 ተጫዋች: <b>${userName || "Player"}</b> (ID: ${userId}${userPhone ? `, 📞 <code>${userPhone}</code>` : ""})\n` +
        `💰 መጠን: <b>${amtStr} ETB</b>\n` +
        `💳 የክፍያ ዘዴ: <b>${method || "TeleBirr"}</b>\n` +
        `🔢 የማረጋገጫ ቁጥር (TxID): <code>${reference || "—"}</code>\n` +
        `⏰ ሰዓት: <b>${new Date().toLocaleTimeString()}</b>\n\n` +
        (cleanSms ? `📄 <b>የተላከው ደረሰኝ/SMS:</b>\n<i>${this.escapeHtml(cleanSms)}</i>\n\n` : "") +
        `👉 <i>እባክዎ Telebirr/CBE ሂሳብዎን ካረጋገጡ በኋላ ከታች ባለው ቁልፍ ያጽድቁ:</i>`;

      const keyboard = transactionId ? {
        inline_keyboard: [
          [
            { text: `✅ አጽድቅ (${amtStr} ETB አስገባ)`, callback_data: `admin_dep_approve:${transactionId}` },
            { text: `❌ ውድቅ አድርግ`, callback_data: `admin_dep_reject:${transactionId}` }
          ]
        ]
      } : undefined;

      // 1. Send to linked Telegram Group
      if (false && this.groupId) {
        await this.sendMessage(this.groupId, text, keyboard ? { reply_markup: keyboard } : {});
      }

      // 2. Also send directly to active Admins / Owners
      if (this.pool) {
        try {
          const adminRows = (await this.pool.query("SELECT telegram_id FROM users WHERE role IN ('ADMIN', 'OWNER') AND telegram_id IS NOT NULL")).rows;
          for (const a of adminRows) {
            if (a.telegram_id && Number(a.telegram_id) !== Number(this.groupId)) {
              this.sendMessage(a.telegram_id, text, keyboard ? { reply_markup: keyboard } : {}).catch(() => {});
            }
          }
        } catch (_) {}
      }
      if (process.env.ADMIN_TELEGRAM_ID && Number(process.env.ADMIN_TELEGRAM_ID) !== Number(this.groupId)) {
        this.sendMessage(process.env.ADMIN_TELEGRAM_ID, text, keyboard ? { reply_markup: keyboard } : {}).catch(() => {});
      }
    } catch (e) {
      console.warn("[Telegram] notifyDepositPending warning:", e.message);
    }
  }

  async approveDepositTransaction(transactionId, adminUserId) {
    if (!this.pool || !transactionId) return false;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const tx = (await client.query("SELECT * FROM transactions WHERE id = $1 FOR UPDATE", [transactionId])).rows[0];
      if (!tx || tx.status !== "pending" || tx.type !== "deposit") {
        await client.query("ROLLBACK");
        return false;
      }
      const depositAmount = Math.abs(Number(tx.amount));
      const col = tx.wallet === "vip" ? "vip_balance" : "play_balance";

      let w = (await client.query(`SELECT ${col} FROM wallets WHERE user_id = $1 FOR UPDATE`, [tx.user_id])).rows[0];
      if (!w) {
        await client.query("INSERT INTO wallets(user_id, main_balance, play_balance, vip_balance) VALUES ($1, 0, 0, 0) ON CONFLICT (user_id) DO NOTHING", [tx.user_id]);
        w = (await client.query(`SELECT ${col} FROM wallets WHERE user_id = $1 FOR UPDATE`, [tx.user_id])).rows[0];
      }
      const before = Number(w ? w[col] : 0);
      const after = Math.round((before + depositAmount) * 100) / 100;
      await client.query(`UPDATE wallets SET ${col} = $1 WHERE user_id = $2`, [after, tx.user_id]);
      await client.query(
        "UPDATE transactions SET status = 'approved', balance_before = $1, balance_after = $2, admin_id = $3, processed_at = now() WHERE id = $4",
        [before, after, adminUserId, transactionId]
      );
      await client.query("COMMIT");

      if (this.io) {
        try {
          this.io.to(`user:${tx.user_id}`).emit("wallet_updated", {
            wallet: tx.wallet === "vip" ? "vip" : "play",
            balance: after,
            amount: depositAmount
          });
        } catch (_) {}
      }

      // Notify player on Telegram
      this.notifyDepositApproved(tx.user_id, depositAmount, tx.method).catch(() => {});
      return true;
    } catch (e) {
      await client.query("ROLLBACK");
      console.error("[Telegram] approveDepositTransaction error:", e.message);
      return false;
    } finally {
      client.release();
    }
  }

  async rejectDepositTransaction(transactionId, adminUserId) {
    if (!this.pool || !transactionId) return false;
    try {
      const res = await this.pool.query(
        "UPDATE transactions SET status = 'rejected', admin_id = $1, processed_at = now() WHERE id = $2 AND status = 'pending' AND type = 'deposit' RETURNING user_id, amount, method",
        [adminUserId, transactionId]
      );
      if (res.rowCount > 0) {
        const tx = res.rows[0];
        const uRes = await this.pool.query("SELECT telegram_id FROM users WHERE id = $1", [tx.user_id]);
        const tgId = uRes.rows[0]?.telegram_id;
        if (tgId) {
          await this.sendMessage(
            tgId,
            `❌ <b>የገቢ ጥያቄዎ ውድቅ ተደርጓል (Deposit Rejected)</b>\n\n` +
            `መጠን: <b>${Math.abs(Number(tx.amount)).toFixed(2)} ETB</b>\n` +
            `ዘዴ: <b>${tx.method}</b>\n\n` +
            `ያስገቡት የክፍያ ማረጋገጫ (TxID) በባንክ አልተገኘም። እባክዎ ትክክለኛውን ከባንክ የደረሰዎትን SMS/TxID አስገብተው እንደገና ይሞክሩ።`
          );
        }
        return true;
      }
      return false;
    } catch (e) {
      console.error("[Telegram] rejectDepositTransaction error:", e.message);
      return false;
    }
  }

  async notifyDepositApproved(userId, amount, method) {
    if (!this.pool || !userId) return;
    try {
      const uRes = await this.pool.query(
        "SELECT u.telegram_id, u.name, u.phone, u.role, w.main_balance, w.play_balance, w.vip_balance FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.id = $1",
        [userId]
      );
      const user = uRes.rows[0];
      if (!user || !user.telegram_id) return;
      const playUrl = await this.getWebAppUrl({ id: userId, name: user.name, phone: user.phone, role: user.role || 'PLAYER' });
      const balance = Number(user.play_balance ?? user.main_balance ?? 0);

      const msg = `🎉 <b>የገቢ ጥያቄዎ ጸድቋል (Deposit Approved)!</b>\n\n` +
        "" +
        `💰 የገባ መጠን: <b>${Number(amount).toFixed(2)} ETB</b>\n` +
        `💳 ዘዴ: <b>${method || "TeleBirr"}</b>\n` +
        `💵 አዲሱ ቀሪ ሂሳብ: <b>${balance.toFixed(2)} ETB</b>\n\n` +
        `✅ <b>ሂሳብዎ ዝግጁ ነው!</b> ጨዋታውን ለመጀመር <b>/start</b> ይበሉ ወይም ከታች ያለውን <b>🎮 አሁኑኑ ተጫወት (Play Now)</b> ይጫኑ:`;

      await this.sendMessage(user.telegram_id, msg, {
        reply_markup: {
          inline_keyboard: [
            [{ text: "🎮 አሁኑኑ ተጫወት (Play Now)", web_app: { url: playUrl } }],
            [{ text: "💰 ቀሪ ሂሳብ (Balance)", callback_data: "cmd_balance" }]
          ]
        }
      });
    } catch (e) {
      console.warn("[Telegram] Could not notify deposit approved:", e.message);
    }
  }

  async notifyAdminWithdrawalRequest(userId, userName, amount, method, account, accountName) {
    try {
      const text = `🚨 <b>አዲስ የወጪ ጥያቄ (New Withdrawal Request)!</b>\n\n` +
        `👤 ተጫዋች: <b>${userName || "User #" + userId}</b> (ID: ${userId})\n` +
        `💰 መጠን: <b>${Number(amount).toFixed(2)} ETB</b>\n` +
        `💳 የክፍያ ዘዴ: <b>${method}</b>\n` +
        `👤 የስም ማረጋገጫ (KYC): <b>${accountName || "N/A"}</b>\n` +
        `📞 ተቀባይ ቁጥር/አካውንት: <code>${account}</code>\n` +
        `⏰ ሰዓት: <b>${new Date().toLocaleTimeString()}</b>\n\n` +
        `👉 <i>ለማጽደቅ/ለመላክ ወደ Admin Dashboard ይግቡ።</i>`;

      if (false && this.groupId) {
        if (this.pool) {
          try {
            const adminRows = (await this.pool.query("SELECT telegram_id FROM users WHERE role IN ('ADMIN', 'OWNER') AND telegram_id IS NOT NULL")).rows;
            for (const a of adminRows) { this.sendMessage(a.telegram_id, text).catch(() => {}); }
          } catch (_) {}
        }
      }
    } catch (e) {
      console.warn("[Telegram] Could not send admin withdrawal alert:", e.message);
    }
  }

  async notifyWithdrawalApproved(userId, amount, method) {
    if (!this.pool || !userId) return;
    try {
      const uRes = await this.pool.query("SELECT telegram_id, name FROM users WHERE id = $1", [userId]);
      const user = uRes.rows[0];
      if (!user?.telegram_id) return;
      const text = `⏳ <b>የወጪ ጥያቄዎ ጸድቋል (Withdrawal Approved)!</b>\n\n` +
        `💰 መጠን: <b>${Number(amount).toFixed(2)} ETB</b>\n` +
        `💳 ዘዴ: <b>${method}</b>\n\n` +
        `ጥያቄዎ በአስተዳዳሪው ተቀባይነት አግኝቷል። ክፍያው በደቂቃዎች ውስጥ ወደ እርስዎ ሂሳብ ይላካል!`;
      await this.sendMessage(user.telegram_id, text);
    } catch (e) {
      console.warn("[Telegram] Could not notify withdrawal approved:", e.message);
    }
  }

  async notifyWithdrawalCompleted(userId, amount, method, reference) {
    if (!this.pool || !userId) return;
    try {
      const uRes = await this.pool.query("SELECT telegram_id, name FROM users WHERE id = $1", [userId]);
      const user = uRes.rows[0];
      if (!user?.telegram_id) return;
      const text = `✅ <b>ክፍያዎ በተሳካ ሁኔታ ተላልፏል (Withdrawal Paid)!</b>\n\n` +
        `💰 የተላከው መጠን: <b>${Number(amount).toFixed(2)} ETB</b>\n` +
        `💳 ዘዴ: <b>${method}</b>\n` +
        (reference ? `🔢 የግብይት ማረጋገጫ (TxID): <code>${reference}</code>\n\n` : `\n`) +
        `ገንዘቡ ወደ ሂሳብዎ ገብቷል! ስለተጫወቱ እናመሰግናለን። 🎉`;
      await this.sendMessage(user.telegram_id, text);
    } catch (e) {
      console.warn("[Telegram] Could not notify withdrawal completed:", e.message);
    }
  }

  async notifyWithdrawalRejected(userId, amount, reason) {
    if (!this.pool || !userId) return;
    try {
      const uRes = await this.pool.query(
        "SELECT u.telegram_id, u.name, w.main_balance FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.id = $1",
        [userId]
      );
      const user = uRes.rows[0];
      if (!user?.telegram_id) return;
      const bal = Number(user.main_balance || 0).toFixed(2);
      const text = `❌ <b>የወጪ ጥያቄዎ ተመላሽ ተደርጓል (Withdrawal Rejected/Refunded)</b>\n\n` +
        `💰 መጠን: <b>${Number(amount).toFixed(2)} ETB</b> (ወደ ዋና ሂሳብዎ ተመልሷል)\n` +
        `💵 አዲሱ ቀሪ ሂሳብ: <b>${bal} ETB</b>\n` +
        (reason ? `📝 ምክንያት: <i>${reason}</i>\n\n` : `\n`) +
        `ማንኛውም ጥያቄ ካለዎት የደንበኞች ድጋፍን ያነጋግሩ።`;
      await this.sendMessage(user.telegram_id, text);
    } catch (e) {
      console.warn("[Telegram] Could not notify withdrawal rejected:", e.message);
    }
  }

  // ==================== 75-BALL BINGO CARD GENERATOR & CHECKER ====================
  generateRandomTicket() {
    const cols = [
      Array.from({ length: 15 }, (_, i) => i + 1),      // B: 1-15
      Array.from({ length: 15 }, (_, i) => i + 16),     // I: 16-30
      Array.from({ length: 15 }, (_, i) => i + 31),     // N: 31-45
      Array.from({ length: 15 }, (_, i) => i + 46),     // G: 46-60
      Array.from({ length: 15 }, (_, i) => i + 61)      // O: 61-75
    ];
    const card = [];
    for (let c = 0; c < 5; c++) {
      const pool = [...cols[c]];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      card.push(pool.slice(0, 5));
    }
    return [0, 1, 2, 3, 4].map(r => [card[0][r], card[1][r], card[2][r], card[3][r], card[4][r]]);
  }

  checkBingo(ticket, called) {
    const s = new Set(called);
    const m = ticket.map(r => r.map(n => s.has(n)));
    for (let r = 0; r < 5; r++) if (m[r].every(Boolean)) return true;
    for (let c = 0; c < 5; c++) if ([0, 1, 2, 3, 4].every(r => m[r][c])) return true;
    return [0, 1, 2, 3, 4].every(i => m[i][i]) || [0, 1, 2, 3, 4].every(i => m[i][4 - i]);
  }

  formatCardGrid(ticket, called) {
    const s = new Set(called || []);
    let out = "┌─────┬─────┬─────┬─────┬─────┐\n";
    out += "│  B  │  I  │  N  │  G  │  O  │\n";
    out += "├─────┼─────┼─────┼─────┼─────┤\n";
    for (let r = 0; r < 5; r++) {
      out += "│";
      for (let c = 0; c < 5; c++) {
        const num = ticket[r][c];
        const isHit = s.has(num);
        const cell = isHit ? `*${num}` : `${num}`;
        out += cell.padStart(4, " ").padEnd(5, " ") + "│";
      }
      out += "\n";
      if (r < 4) out += "├─────┼─────┼─────┼─────┼─────┤\n";
    }
    out += "└─────┴─────┴─────┴─────┴─────┘";
    return out;
  }
}

module.exports = TelegramBingoService;
