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

// 接收消息 - 先回复空字符串，再异步处理
app.post('/', (req, res) => {
  const xml = req.body;

  xml2js.parseStringPromise(xml, { explicitArray: false }).then(result => {
    const msg = result.xml;
    const msgType = msg.MsgType;
    const fromUser = msg.FromUserName;

    console.log(`[${new Date().toISOString()}] 收到消息: ${msg.Content || msgType}`);

    // 先回复success，告诉微信已收到
    res.send('success');

    // 异步处理消息
    if (msgType === 'text') {
      handleTextMessage(fromUser, msg.Content);
    } else if (msgType === 'event') {
      handleEvent(fromUser, msg);
    }
  }).catch(err => {
    console.error('解析消息失败:', err);
    res.send('success');
  });
});

// 处理文本消息
async function handleTextMessage(toUser, content) {
  try {
    const aiReply = await callAI(content);
    await sendWechatMessage(toUser, aiReply);
  } catch (err) {
    console.error('处理消息失败:', err);
    await sendWechatMessage(toUser, '处理消息出错，请稍后再试');
  }
}

// 处理事件
async function handleEvent(toUser, msg) {
  const eventType = msg.Event;
  if (eventType === 'subscribe') {
    await sendWechatMessage(toUser, '你好！我是AI助手，有什么可以帮你的吗？');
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

// 获取access_token
function getAccessToken() {
  return new Promise((resolve, reject) => {
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${config.wechat.appId}&secret=${config.wechat.appSecret}`;
    httpsGet(url).then(body => {
      const json = JSON.parse(body);
      if (json.access_token) {
        resolve(json.access_token);
      } else {
        reject(new Error('获取access_token失败: ' + body));
      }
    }).catch(reject);
  });
}

// 通过客服消息接口发送消息
async function sendWechatMessage(toUser, content) {
  try {
    const token = await getAccessToken();
    const data = JSON.stringify({
      touser: toUser,
      msgtype: 'text',
      text: { content: content }
    });

    const url = `https://api.weixin.qq.com/cgi-bin/message/custom/send?access_token=${token}`;
    const result = await httpsPost(url, data);
    console.log('发送消息结果:', result);
  } catch (err) {
    console.error('发送消息失败:', err);
  }
}

// HTTP GET
function httpsGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
}

// HTTP POST
function httpsPost(url, data) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const options = {
      hostname: urlObj.hostname,
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      }
    };
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => resolve(body));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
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
