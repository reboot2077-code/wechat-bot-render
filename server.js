const express = require('express');
const crypto = require('crypto');
const xml2js = require('xml2js');
const https = require('https');

const app = express();

const config = {
  wechat: {
    token: process.env.WECHAT_TOKEN || 'catchgoose2024',
    appId: process.env.WECHAT_APPID || 'wx112f67843651dc53',
    appSecret: process.env.WECHAT_APPSECRET || '8d255e3ab3a43d027fedbbe730d8c055'
  },
  ai: {
    apiKey: process.env.AI_API_KEY || 'sk-542c7df1b8cb4758b3a24ea71a517c2e',
    model: process.env.AI_MODEL || 'deepseek-chat'
  }
};

app.use(express.text({ type: 'text/xml' }));

// 存储待发送的回复
const pendingReplies = {};

// 微信服务器验证
app.get('/', (req, res) => {
  const { signature, timestamp, nonce, echostr } = req.query;
  const arr = [config.wechat.token, timestamp, nonce].sort();
  const hash = crypto.createHash('sha1').update(arr.join('')).digest('hex');
  if (hash === signature) {
    res.send(echostr);
  } else {
    res.status(403).send('Invalid signature');
  }
});

// 接收消息
app.post('/', async (req, res) => {
  try {
    const xml = req.body;
    const result = await xml2js.parseStringPromise(xml, { explicitArray: false });
    const msg = result.xml;
    
    const fromUser = msg.FromUserName;
    const content = msg.Content || '';
    const msgType = msg.MsgType;
    
    console.log(`[${new Date().toISOString()}] 收到消息: ${content}`);
    
    // 先检查有没有待发送的回复
    if (pendingReplies[fromUser]) {
      const reply = buildReply(fromUser, config.wechat.appId, pendingReplies[fromUser]);
      delete pendingReplies[fromUser];
      res.type('application/xml').send(reply);
      return;
    }
    
    // 只处理文本消息
    if (msgType !== 'text') {
      const reply = buildReply(fromUser, config.wechat.appId, '目前只支持文字消息哦~');
      res.type('application/xml').send(reply);
      return;
    }
    
    // 立即回复"正在思考..."
    const thinkingReply = buildReply(fromUser, config.wechat.appId, '正在思考中，请稍候...');
    res.type('application/xml').send(thinkingReply);
    
    // 异步调用AI
    handleTextMessage(fromUser, content);
    
  } catch (err) {
    console.error('处理消息失败:', err);
    const reply = buildReply('', '', '处理消息出错，请稍后再试');
    res.type('application/xml').send(reply);
  }
});

// 处理文本消息
async function handleTextMessage(toUser, content) {
  try {
    const aiReply = await callAI(content);
    // 存储回复，等用户下次发消息时带上
    pendingReplies[toUser] = aiReply;
    console.log(`[${new Date().toISOString()}] AI回复已准备好，等待用户下次发消息`);
  } catch (err) {
    console.error('AI处理失败:', err);
    pendingReplies[toUser] = 'AI处理出错，请稍后再试';
  }
}

// 构建XML回复
function buildReply(toUser, fromUser, content) {
  const timestamp = Math.floor(Date.now() / 1000);
  return `<xml>
  <ToUserName><![CDATA[${toUser}]]></ToUserName>
  <FromUserName><![CDATA[${fromUser}]]></FromUserName>
  <CreateTime>${timestamp}</CreateTime>
  <MsgType><![CDATA[text]]></MsgType>
  <Content><![CDATA[${content}]]></Content>
</xml>`;
}

// 调用 AI API
function callAI(message) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({
      model: config.ai.model,
      messages: [{ role: 'user', content: message }],
      max_tokens: 1000
    });

    const options = {
      hostname: 'api.deepseek.com',
      path: '/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.ai.apiKey}`,
        'Content-Length': Buffer.byteLength(data)
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          if (json.error) {
            reject(new Error(json.error.message || 'AI API错误'));
            return;
          }
          if (json.choices && json.choices[0] && json.choices[0].message) {
            resolve(json.choices[0].message.content);
          } else {
            reject(new Error('AI返回格式异常'));
          }
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

const PORT = process.env.PORT || 10000;
app.listen(PORT, () => {
  console.log(`微信机器人运行在端口 ${PORT}`);
  console.log('等待消息中...');
});
