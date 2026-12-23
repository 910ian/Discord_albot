process.loadEnvFile();  //讀取 .env 檔
const { Client, GatewayIntentBits, ActivityType, MessageFlags, ThreadAutoArchiveDuration } = require('discord.js');

const client = new Client({ intents: [
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMessages,  //接收伺服器訊息
  GatewayIntentBits.MessageContent  //讀取訊息的附件，要在 Developer Portal 開啟 Message Content Intent
] });

const MAX_UPLOAD_SIZE = 35 * 1024 * 1024;  //Apps Script 單次最多約 50MB，轉成 base64 會變大約 1.33 倍

client.once('clientReady', () => {
  client.user.setActivity('你的需求', { type: ActivityType.Listening });  //設置狀態為"在聽你需要幫什麼忙"
  client.user.setStatus('online');  //設置狀態為"在線"
  console.log(`Logged in as ${client.user.tag}!`);
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === 'ping') {
      const response = await interaction.reply({
        content: "正在計算延遲......",
        withResponse: true
      });
      const msg = response.resource.message;

      const ping = msg.createdTimestamp - interaction.createdTimestamp;

      await interaction.editReply(`機器人延遲：${ping} ms\nＡＰＩ延遲：${client.ws.ping} ms`);
    }

    if (interaction.commandName === 'bot-info') {
      await interaction.reply(
        '查看延遲 : /ping\n'+
        '創建相簿 : /create-album\n'+
        '對啦，目前就兩個而已啦'
      );
    }

    if (interaction.commandName === 'create-album'){
      const name = interaction.options.getString('name');

      //只能在相簿專用頻道使用
      if (interaction.channelId !== process.env.ALBUM_CHANNEL_ID) {
        return interaction.reply({ content: `請到 <#${process.env.ALBUM_CHANNEL_ID}> 使用這個指令`, flags: MessageFlags.Ephemeral });
      }

      try {
        await interaction.deferReply();
        const thread = await interaction.channel.threads.create({
          name: `📷 ${name}`,
          autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,  //一週沒有新訊息就自動封存，因為DC有活躍討論串上限
          reason: `${interaction.user.tag} 建立相簿`
        });
        await thread.members.add(interaction.user.id);  //把建立者加入討論串
        await thread.send(`這是 <@${interaction.user.id}> 建立的相簿「${name}」，把照片傳到這裡吧！`);

        await interaction.editReply(`已建立相簿：${thread}`);
      } catch (error) {
        console.error(error);
        //defer 之後不能改成只有自己看得到，所以先刪掉公開的回覆，再補一則只有自己看得到的訊息
        await interaction.deleteReply().catch(() => {});
        await interaction.followUp({ content: '建立相簿失敗，請確認機器人有「建立公開討論串」的權限', flags: MessageFlags.Ephemeral }).catch(console.error);
      }
    }
  } catch (error) {
    console.error(`指令 /${interaction.commandName} 發生錯誤：`, error);
  }
});

//相簿討論串裡有人傳照片或影片，就同步到 Google 雲端硬碟
client.on('messageCreate', async message => {
  if (message.author.bot) return;
  if (!message.channel.isThread() || message.channel.parentId !== process.env.ALBUM_CHANNEL_ID) return;

  const images = message.attachments.filter(a => a.contentType?.startsWith('image/') || a.contentType?.startsWith('video/'));  //照片和影片
  if (images.size === 0) return;

  const albumName = message.channel.name.replace(/^📷 /, '');  //資料夾名稱不要相機符號
  const time = message.createdAt.toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }).replace(' ', '_').replaceAll(':', '');  //例如 2026-11-01_193005
  let allOk = true;

  for (const image of images.values()) {
    try {
      if (image.size > MAX_UPLOAD_SIZE) throw new Error(`檔案太大（${image.size} bytes）`);

      const download = await fetch(image.url);
      if (!download.ok) throw new Error(`從 Discord 下載失敗（HTTP ${download.status}）`);
      const data = Buffer.from(await download.arrayBuffer()).toString('base64');
      const res = await fetch(process.env.DRIVE_UPLOAD_URL, {
        method: 'POST',
        body: JSON.stringify({
          secret: process.env.DRIVE_UPLOAD_SECRET,
          threadId: message.channel.id,
          threadName: albumName,
          fileName: `${time}_${message.author.username}_${image.name}`,
          mimeType: image.contentType,
          data
        })
      });
      if (!res.ok) throw new Error(`上傳到雲端硬碟失敗（HTTP ${res.status}）`);
      const text = await res.text();
      let result;
      try {
        result = JSON.parse(text);
      } catch {
        throw new Error(`Apps Script 回傳的不是 JSON：${text.slice(0, 200)}`);
      }
      if (!result.ok) throw new Error(result.error || 'Apps Script 回傳失敗，但沒有附上錯誤訊息');
    } catch (error) {
      allOk = false;
      console.error(`上傳 ${image.name} 失敗：`, error);
    }
  }

  await message.react(allOk ? '✅' : '❌').catch(console.error);  //用表情符號告訴大家有沒有同步成功
});

//最後一道防線：漏接的錯誤只印出來，不要讓整個 bot 掛掉
client.on('error', error => console.error('Discord client 錯誤：', error));
process.on('unhandledRejection', error => console.error('未處理的錯誤：', error));

client.login( process.env.DISCORD_TOKEN );
