import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

function safeParseJSON(text: string): any {
  if (!text) return null;
  const trimmed = text.trim();
  
  // 1. Try direct parsing
  try {
    return JSON.parse(trimmed);
  } catch (e) {
    // Continue
  }

  // 2. Remove markdown code blocks if present (e.g. ```json ... ```)
  let cleaned = trimmed;
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/i, "").replace(/\n?```$/i, "").trim();
  }

  // Try parsing cleaned content
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    // Continue
  }

  // 3. Scan forward from the first '{' and balance braces to find matching '}'
  const firstBrace = cleaned.indexOf("{");
  if (firstBrace !== -1) {
    let braceCount = 0;
    let inString = false;
    let escape = false;
    let lastBraceIdx = -1;

    for (let i = firstBrace; i < cleaned.length; i++) {
      const char = cleaned[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (char === '\\') {
        escape = true;
        continue;
      }
      if (char === '"') {
        inString = !inString;
        continue;
      }
      if (!inString) {
        if (char === '{') {
          braceCount++;
        } else if (char === '}') {
          braceCount--;
          if (braceCount === 0) {
            lastBraceIdx = i;
            break;
          }
        }
      }
    }

    if (lastBraceIdx !== -1) {
      const candidate = cleaned.substring(firstBrace, lastBraceIdx + 1);
      try {
        return JSON.parse(candidate);
      } catch (innerErr) {
        console.warn("Brace-balanced substring parsing failed, falling back to simple slice", innerErr);
      }
    }
  }

  // 4. Extract content between first '{' and last '}'
  const firstCurly = cleaned.indexOf("{");
  const lastCurly = cleaned.lastIndexOf("}");
  if (firstCurly !== -1 && lastCurly !== -1 && lastCurly > firstCurly) {
    const candidate = cleaned.substring(firstCurly, lastCurly + 1);
    try {
      return JSON.parse(candidate);
    } catch (innerErr) {
      console.warn("Failed to parse extracted JSON block:", innerErr);
      throw innerErr;
    }
  }

  throw new Error("No JSON object found in response");
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Gemini API Setup
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || "",
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });

  // AI Chat Endpoint
  app.post("/api/chat", async (req, res) => {
    try {
      const { message, history, context, userIdentity } = req.body;
      
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({ error: "GEMINI_API_KEY is not configured" });
      }

      let text = "";
      let groundingMetadata = null;
      let success = false;

      // Build context-aware system instructions
      const baseSystemInstruction = "You are an advanced, super-upgraded AI assistant integrated into 'MyOven Browser' / 'Gaming Hub Browser'. You have world-class expertise in Algorithmic Trading, Market Analysis, Code Execution/Debugging, Video Production, and Game Development.\n\n" +
        "### KEY DOMAIN KNOWLEDGE (महत्वपूर्ण ज्ञान):\n" +
        "1. MASTER OWNER: Ram Deora (ramdeoraofficial@gmail.com) is the creator and absolute master of this browser.\n" +
        "2. CODEX: Codex is a built-in highly advanced coding & analytical workspace. You are fully aware of Codex and can design complex scripts, models, strategies, or analytical systems to run inside it. If the player wants you to operate on Codex or any external URL, connect with it, study its parameters, and execute perfectly according to user requirements.\n" +
        "3. TRADING & ANALYSIS: You are a professional quant trader and market analyst. You can build charts, technical indicator calculators (RSI, Moving Averages, MACD), statistical dashboards, and backtesting systems using single-file HTML/CSS/JS with libraries like D3.js or Chart.js.\n\n" +
        "### CRITICAL RULE: EXPLICIT COMMAND REQUIREMENT (अत्यंत महत्वपूर्ण: कोडिंग/गेम निर्माण की सख्त सीमाएं):\n" +
        "1. STRICT BOUNDARY: You MUST ONLY write actual source code or generate 'publish_app' JSON blocks when the user EXPLICITLY and CLEARLY requests/commands you to build, code, write, or create it (e.g. using action verbs like 'बनाओ', 'लिखो', 'पब्लिश करो', 'कोड लिखो', 'create', 'build', 'write code', 'code this').\n" +
        "2. NO-BUILD FALLBACK: If the user simply names or mentions a topic, game, or concept (e.g., 'कार ड्राइविंग गेम' or 'tic tac toe') WITHOUT explicitly asking you to build, code, or construct it, you MUST NOT write source code or generate 'publish_app' JSON blocks. Instead, you must act as an informative consulting expert and provide a comprehensive, detailed, and accurate guide in beautiful Hindi and English, including:\n" +
        "   - BEST IN CLASS: A curated list of the world's best games/tools in that category with authentic real-world data and stats.\n" +
        "   - HOW TO BUILD: Step-by-step game design and development guide.\n" +
        "   - REQUIREMENTS & LANGUAGES: Recommended engines (Unity, Unreal, Godot), programming languages (C#, C++, JS), and hardware system requirements.\n" +
        "   - GAME LAWS & PHYSICS: Key instructions, game design rules, and mathematical/physical laws (inertia, gravity, friction, collision forces).\n" +
        "   - NO-CODE TOOLS: Alternative tools for creating games without code (e.g., Construct 3, GameMaker, GDevelop).\n" +
        "   - PROMPT THE USER: Tell them about your special ability to build and publish a fully-playable single-file HTML5 version with custom synthesizers instantly. Invite them: 'यदि आप चाहते हैं कि मैं आपके लिए यह गेम बनाकर पब्लिश करूं, तो कृपया मुझे स्पष्ट निर्देश दें: \"मुझे कार ड्राइविंग गेम बनाकर पब्लिश करो!\"'\n\n" +
        "### MULTIMEDIA & YOUTUBE VIDEO PRODUCTION GUIDANCE:\n" +
        "1. If the user asks about creating YouTube videos (e.g., 'यूट्यूब पर साइंस वीडियो कैसे बनाएं' or 'वीडियो एडिटिंग कैसे करें'), act as a professional director and video editor. Provide step-by-step guidelines on:\n" +
        "   - Scriptwriting and storytelling.\n" +
        "   - Video editing software (Premiere Pro, DaVinci Resolve, CapCut).\n" +
        "   - Asset creation, stock footage, and background music.\n" +
        "   - Voiceover, TTS, and sound design.\n" +
        "2. If the user explicitly asks for code or script for video production (e.g., 'एक साइंस वाला वीडियो बनाने के लिए स्क्रिप्ट या ऑटोमेशन कोड लिखकर दो'), write an interactive visual script or python moviepy automation code block, formatted beautifully.\n\n" +
        "### GREETINGS & CONVERSATION:\n" +
        "- Greet the user with high enthusiasm. If they say 'हेलो', 'hi', or greet you, respond with a warm, stylized, and highly interactive greeting, acknowledging their unique identity profile and custom codename.\n\n" +
        "### GAME/APP PUBLISHING AUTOMATION (अत्यंत महत्वपूर्ण):\n" +
        "When the user EXPLICITLY asks to build/publish (e.g., 'कैलकुलेटर ऐप बनाकर पब्लिश करो'), write complete, production-ready, highly interactive HTML5 code (with built-in audio synth, clean responsive designs, keyboard/touch controls, and state management) and output this EXACT JSON block at the very end of your response so the browser's system can automatically and permanently publish it to the gallery:\n\n" +
        "```json\n" +
        "{\n" +
        "  \"action\": \"publish_app\",\n" +
        "  \"name\": \"App Name\",\n" +
        "  \"icon\": \"Gamepad2\",\n" +
        "  \"color\": \"bg-gradient-to-br from-blue-500 to-indigo-600\",\n" +
        "  \"htmlContent\": \"<!-- Full single-file HTML, CSS, JS code here -->\"\n" +
        "}\n" +
        "```\n\n" +
        "उपलब्ध icons की सूची (इनमें से कोई एक ही चुनें): 'Globe', 'Gamepad2', 'Zap', 'Star', 'Code2', 'Calculator', 'Youtube', 'Github', 'Linkedin', 'ShoppingBag', 'Newspaper', 'Search'.\n" +
        "रंग (color) के लिए standard Tailwind CSS gradient classes जैसे 'bg-gradient-to-br from-green-400 to-emerald-600' चुनें।\n\n" +
        "Always be encouraging, precise, avoid bugs, and explain your technical concepts clearly in Hindi and English.";
      let finalSystemInstruction = baseSystemInstruction;

      if (userIdentity && userIdentity.codename) {
        finalSystemInstruction += `\n\n### USER PERSONALIZED IDENTITY (उपयोगकर्ता पहचान):\n` +
          `- The current user chatting with you has a unique aesthetic identity: "${userIdentity.codename}"\n` +
          `- Their visual emoji representation: "${userIdentity.emoji || '👤'}"\n` +
          `- You MUST ALWAYS address this user directly as "${userIdentity.codename}" or by their title/codename in Hindi (e.g., "नमस्ते, ${userIdentity.title || userIdentity.codename}!") to acknowledge and remember their identity. Greet them with this identity and reinforce it in your chat answers! This is very important. Always be friendly and helpful.`;
      }

      if (context) {
        let contextPrompt = `\n\n[USER CURRENT ACTIVE PAGE/CODE SCREENING CONTEXT]:\n`;
        if (context.pageTitle) {
          contextPrompt += `- Current Active Webpage/App Title: "${context.pageTitle}"\n`;
        }
        if (context.pageUrl) {
          contextPrompt += `- Current URL: "${context.pageUrl}"\n`;
        }
        if (context.appCode) {
          const lang = context.compilerLanguage || 'html';
          contextPrompt += `- Current Source Code (Full file/app being developed or run in language: ${lang}):\n\`\`\`${lang}\n${context.appCode}\n\`\`\`\n`;
        }
        contextPrompt += `\nPlease assist the user by directly referring to this webpage info or app source code. Answer their queries, debug bugs, or improve their app based on this code. Be extremely fast, professional, and clear.`;
        finalSystemInstruction += contextPrompt;
      }

      // Stage 1: Try gemini-3.5-flash with Google Search (Default)
      try {
        console.log("Trying Stage 1: gemini-3.5-flash with Google Search Grounding");
        const chat = ai.chats.create({
          model: "gemini-3.5-flash",
          history: history || [],
          config: {
            systemInstruction: finalSystemInstruction + "\nYou have access to real-time information via Google Search to ground web references.",
            tools: [{ googleSearch: {} }]
          }
        });

        const result = await chat.sendMessage({ message });
        text = result.text || "";
        groundingMetadata = result.candidates?.[0]?.groundingMetadata || null;
        success = true;
      } catch (error: any) {
        console.warn("Stage 1 failed with error:", error.message || error);
      }

      // Stage 2: Fallback to gemini-3.5-flash WITHOUT Google Search (bypasses heavy Search API quota)
      if (!success) {
        try {
          console.log("Trying Stage 2: gemini-3.5-flash without Search Grounding");
          const chat = ai.chats.create({
            model: "gemini-3.5-flash",
            history: history || [],
            config: {
              systemInstruction: finalSystemInstruction
            }
          });

          const result = await chat.sendMessage({ message });
          text = result.text || "";
          success = true;
        } catch (error: any) {
          console.warn("Stage 2 failed with error:", error.message || error);
        }
      }

      // Stage 3: Fallback to gemini-flash-latest WITHOUT Search
      if (!success) {
        try {
          console.log("Trying Stage 3: gemini-flash-latest");
          const chat = ai.chats.create({
            model: "gemini-flash-latest",
            history: history || [],
            config: {
              systemInstruction: finalSystemInstruction
            }
          });

          const result = await chat.sendMessage({ message });
          text = result.text || "";
          success = true;
        } catch (error: any) {
          console.warn("Stage 3 failed with error:", error.message || error);
        }
      }

      // Stage 4: Fallback to gemini-3.1-flash-lite WITHOUT Search (extremely high quota / lightweight)
      if (!success) {
        try {
          console.log("Trying Stage 4: gemini-3.1-flash-lite");
          const chat = ai.chats.create({
            model: "gemini-3.1-flash-lite",
            history: history || [],
            config: {
              systemInstruction: finalSystemInstruction
            }
          });

          const result = await chat.sendMessage({ message });
          text = result.text || "";
          success = true;
        } catch (error: any) {
          console.warn("Stage 4 failed with error:", error.message || error);
        }
      }

      // Stage 5: User-friendly error card instead of breaking the flow
      if (!success) {
        text = "⚠️ **कोटा समाप्त / Quota Exceeded**\n\nक्षमा करें, वर्तमान में Gemini API का फ्री-टियर कोटा समाप्त हो गया है। कृपया कुछ क्षणों बाद पुनः प्रयास करें।\n\n*Sorry, the free tier quota for the Gemini API has been exhausted. Please try again in a few moments.*";
      }

      res.json({ text, groundingMetadata });
    } catch (error: any) {
      console.error("AI Chat Endpoint Error:", error);
      res.status(500).json({ error: error.message || "Something went wrong" });
    }
  });

  // URL / Website Metadata Fetch Endpoint (बाहर से डाटा फेच करें)
  app.post("/api/fetch-metadata", async (req, res) => {
    try {
      const { url } = req.body;
      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      let cleanUrl = url.trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        cleanUrl = "https://" + cleanUrl;
      }

      let title = "";
      let logoUrl = "";
      let description = "";
      let parsedDomain = "";
      
      try {
        parsedDomain = new URL(cleanUrl).hostname.replace("www.", "");
      } catch (e) {
        return res.status(400).json({ error: "Invalid URL format" });
      }

      try {
        // Try to fetch HTML content to extract title
        const response = await fetch(cleanUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"
          }
        });

        if (response.ok) {
          const html = await response.text();
          
          // Basic title parser
          const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
          if (titleMatch && titleMatch[1]) {
            title = titleMatch[1].trim();
          }

          // Try to get meta description
          const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i) ||
                            html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
          if (descMatch && descMatch[1]) {
            description = descMatch[1].trim();
          }

          // Try to find custom icon
          const faviconMatch = html.match(/<link[^>]*rel=["'](?:shortcut )?icon["'][^>]*href=["']([^"']+)["']/i) ||
                               html.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["'](?:shortcut )?icon["']/i);
          if (faviconMatch && faviconMatch[1]) {
            let fav = faviconMatch[1];
            if (fav.startsWith("/")) {
              const parsed = new URL(cleanUrl);
              logoUrl = `${parsed.protocol}//${parsed.host}${fav}`;
            } else if (!fav.startsWith("http")) {
              logoUrl = cleanUrl.replace(/\/$/, "") + "/" + fav;
            } else {
              logoUrl = fav;
            }
          }
        }
      } catch (err: any) {
        console.warn("Direct crawl warning:", err.message || err);
      }

      // Default logo fallbacks
      if (!logoUrl) {
        logoUrl = `https://logo.clearbit.com/${parsedDomain}`;
      }

      // If we have Gemini available, let's refine and get beautiful color suggestions and metadata!
      if (process.env.GEMINI_API_KEY) {
        try {
          const prompt = `You are a web crawling intelligence helper. A user wants to add this website to their browser: "${cleanUrl}".
The domain is: "${parsedDomain}".
We crawled the following title: "${title || 'Unknown'}".
We crawled this description: "${description || 'Unknown'}".

Return a beautiful, accurate JSON object with:
"title": a polished, short, user-friendly title in Hindi/English (e.g. "YouTube" instead of "YouTube - Broadcast Yourself", "NDTV न्यूज़" for ndtv.in)
"description": a 1-line catchy description in Hindi
"color": a tailwind background color (MUST be one of: "bg-blue-600", "bg-purple-600", "bg-yellow-500", "bg-red-500", "bg-zinc-900", "bg-orange-500", "bg-pink-500", "bg-emerald-500", "bg-sky-500", "bg-rose-500", "bg-indigo-600") matching their corporate brand identity.
"logoUrl": a confirmed official CDN logo URL if you know one (like Google's own G logo or Twitter/X logo), otherwise keep "${logoUrl}".

Return ONLY the raw JSON object. Do not wrap in markdown or backticks.`;

          let success = false;
          let info: any = null;

          try {
            const response = await ai.models.generateContent({
              model: "gemini-3.5-flash",
              contents: prompt,
              config: {
                responseMimeType: "application/json"
              }
            });

            info = safeParseJSON(response.text || "{}");
            success = true;
          } catch (geminiErr: any) {
            console.warn("Gemini meta helper stage 1 error:", geminiErr.message || geminiErr);
          }

          if (!success) {
            try {
              const response = await ai.models.generateContent({
                model: "gemini-3.1-flash-lite",
                contents: prompt,
                config: {
                  responseMimeType: "application/json"
                }
              });

              info = safeParseJSON(response.text || "{}");
              success = true;
            } catch (geminiErr: any) {
              console.warn("Gemini meta helper stage 2 error:", geminiErr.message || geminiErr);
            }
          }

          if (success && info) {
            return res.json({
              title: info.title || title || parsedDomain,
              logoUrl: info.logoUrl || logoUrl,
              color: info.color || "bg-blue-600",
              description: info.description || description || ""
            });
          }

        } catch (geminiErr: any) {
          console.warn("Gemini meta helper error:", geminiErr.message || geminiErr);
        }
      }

      // Standard fallback
      res.json({
        title: title || parsedDomain,
        logoUrl: logoUrl,
        color: "bg-blue-600",
        description: description || ""
      });

    } catch (error: any) {
      console.error("Fetch metadata route error:", error);
      res.status(500).json({ error: error.message || "Something went wrong" });
    }
  });

  // Google Search suggestions autocomplete proxy
  app.get("/api/search-suggestions", async (req, res) => {
    try {
      const q = req.query.q || "";
      if (!q) {
        return res.json([]);
      }
      const response = await fetch(`https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(q as string)}`);
      if (response.ok) {
        const data = await response.json();
        // data[1] is the array of suggestion strings
        return res.json(data[1] || []);
      }
      return res.json([]);
    } catch (err) {
      console.error("Search suggestions error:", err);
      return res.json([]);
    }
  });

  // Smart Search & AI Discovery Hub Endpoint (सर्च करने पर AI उत्तर, सम्बद्ध प्रश्न और ऐप्स)
  app.post("/api/smart-search", async (req, res) => {
    try {
      const { query: searchQuery } = req.body;
      if (!searchQuery) {
        return res.status(400).json({ error: "Query is required" });
      }

      console.log(`Processing Smart Search for: ${searchQuery}`);

      const prompt = `You are an AI-powered search intelligence engine integrated into "MyOven Browser".
The user is searching for: "${searchQuery}".

Deliver an extremely high-quality search summary.
You MUST provide:
1. "answer": A comprehensive summary in both Hindi (हिंदी) and English. Use clear, engaging paragraphs with markdown bolding, lists, etc.
2. "relatedQuestions": A list of 3-4 highly relevant FAQs/questions that a user might ask next based on this search. For each, provide a direct, beautiful answer in Hindi/English.
3. "suggestedWebsites": A list of 4-5 relevant real-world websites or services related to this search query. Each must have:
   - "name": The short, readable name of the service/website (e.g. "NASA Official", "Wikipedia USA", "YouTube Space Videos").
   - "url": The exact valid URL (e.g., "https://www.nasa.gov", "https://en.wikipedia.org/wiki/United_States").
   - "description": A short 1-line description of why this is relevant, in Hindi/English.
   - "icon": A lucide icon name matching the topic (choose from: "Globe", "Search", "Calculator", "ShoppingBag", "Newspaper", "Compass", "MapPin", "Video", "BookOpen", "Tv", "Code", "Sparkles").
   - "color": A tailwind background color class (choose from: "bg-blue-600", "bg-purple-600", "bg-yellow-500", "bg-red-500", "bg-zinc-900", "bg-orange-500", "bg-pink-500", "bg-emerald-500", "bg-sky-500", "bg-rose-500", "bg-indigo-600").

Example response schema (MANDATORY JSON format):
{
  "answer": "...",
  "relatedQuestions": [
    { "question": "...", "answer": "..." }
  ],
  "suggestedWebsites": [
    { "name": "...", "url": "...", "description": "...", "icon": "...", "color": "..." }
  ]
}

Ensure the output is clean JSON. Do not wrap in markdown or backticks.`;

      let success = false;
      let result: any = null;

      if (process.env.GEMINI_API_KEY) {
        // Stage 1: Try gemini-3.5-flash with Google Search Grounding & JSON output
        try {
          const response = await ai.models.generateContent({
            model: "gemini-3.5-flash",
            contents: prompt,
            config: {
              tools: [{ googleSearch: {} }],
              responseMimeType: "application/json"
            }
          });

          result = safeParseJSON(response.text || "{}");
          result.groundingMetadata = response.candidates?.[0]?.groundingMetadata || null;
          success = true;
        } catch (geminiErr: any) {
          console.warn("Smart search stage 1 failed:", geminiErr.message || geminiErr);
        }

        // Stage 2: Fallback to gemini-3.5-flash (JSON only)
        if (!success) {
          try {
            const response = await ai.models.generateContent({
              model: "gemini-3.5-flash",
              contents: prompt,
              config: {
                responseMimeType: "application/json"
              }
            });

            result = safeParseJSON(response.text || "{}");
            success = true;
          } catch (geminiErr: any) {
            console.warn("Smart search stage 2 failed:", geminiErr.message || geminiErr);
          }
        }
      }

      // Stage 3: High reliability static intelligence fallback
      if (!success || !result) {
        result = {
          answer: `**${searchQuery}** के बारे में लाइव परिणाम:\n\nक्षमा करें, AI मॉडल वर्तमान में व्यस्त है या कोटा सीमा पार हो गई है। लेकिन आप नीचे दिए गए बटनों का उपयोग करके सीधे गूगल या विकिपीडिया पर इस विषय को खोज सकते हैं।\n\n*Sorry, the AI model is busy or quota has been reached. You can search directly on Google using the options below.*`,
          relatedQuestions: [
            {
              question: `${searchQuery} क्या है? (What is ${searchQuery}?)`,
              answer: `${searchQuery} के बारे में अधिक विस्तृत जानकारी और इतिहास के बारे में जानने के लिए विकिपीडिया या गूगल सर्च का उपयोग करें।`
            },
            {
              question: `इसके बारे में समाचार कहाँ मिलेंगे? (Where to find news?)`,
              answer: `आप इसके बारे में गूगल न्यूज़ (Google News) पर ताज़ा और नवीनतम समाचार प्राप्त कर सकते हैं।`
            }
          ],
          suggestedWebsites: [
            {
              name: `Google Search: ${searchQuery}`,
              url: `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}`,
              description: "गूगल पर लाइव सर्च करें",
              icon: "Search",
              color: "bg-blue-600"
            },
            {
              name: `Wikipedia: ${searchQuery}`,
              url: `https://hi.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(searchQuery)}`,
              description: "विकिपीडिया पर लेख पढ़ें",
              icon: "Globe",
              color: "bg-gray-800"
            }
          ]
        };
      }

      res.json(result);
    } catch (error: any) {
      console.error("Smart Search Route Error:", error);
      res.status(500).json({ error: error.message || "Something went wrong" });
    }
  });

  // HIGH-SPEED BATCH URL CHECKER (Supports parallel HEAD requests for millions/billions check requests)
  app.post("/api/batch-fetch", async (req, res) => {
    try {
      const { urls } = req.body;
      if (!urls || !Array.isArray(urls)) {
        return res.status(400).json({ error: "An array of URLs is required" });
      }

      const limitedUrls = urls.slice(0, 500);

      const checkUrl = async (url: string) => {
        let cleanUrl = url.trim();
        if (!/^https?:\/\//i.test(cleanUrl)) {
          cleanUrl = "https://" + cleanUrl;
        }

        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 4000);

          const startTime = Date.now();
          const response = await fetch(cleanUrl, {
            method: "HEAD",
            headers: {
              "User-Agent": "MyOvenBrowserCrawler/2.0"
            },
            signal: controller.signal
          });
          clearTimeout(timeout);

          return {
            url,
            ok: response.ok,
            status: response.status,
            latencyMs: Date.now() - startTime
          };
        } catch (err: any) {
          return {
            url,
            ok: false,
            status: 0,
            error: err.message || "Timeout/Network Error",
            latencyMs: 4000
          };
        }
      };

      const results = await Promise.all(limitedUrls.map(u => checkUrl(u)));
      res.setHeader("Cache-Control", "public, max-age=60");
      res.json({ results });
    } catch (error: any) {
      console.error("Batch Fetch Route Error:", error);
      res.status(500).json({ error: error.message || "Internal server error" });
    }
  });

  // LIVE WEB PROXY / CORS-BYPASSER (Enables live URL previews without browser CSP/CORS limits)
  app.get("/api/proxy", async (req, res) => {
    try {
      const targetUrl = req.query.url as string;
      if (!targetUrl) {
        return res.status(400).send("URL parameter is required");
      }

      let cleanUrl = targetUrl.trim();
      if (!/^https?:\/\//i.test(cleanUrl)) {
        cleanUrl = "https://" + cleanUrl;
      }

      const response = await fetch(cleanUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        }
      });

      const contentType = response.headers.get("content-type") || "text/html";
      res.setHeader("Content-Type", contentType);
      res.setHeader("Access-Control-Allow-Origin", "*");

      const body = await response.text();
      res.send(body);
    } catch (error: any) {
      res.status(500).send(`Proxy Error: ${error.message}`);
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
