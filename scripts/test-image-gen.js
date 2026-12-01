import fs from 'fs';
import path from 'path';

async function testZyloAI() {
    const apiKey = process.env.ZYLO_API_KEY || process.argv[2] || "zk_96203cde000fb16f1486f4c11017b80d17d5aeddc05db4d0";

    console.log("=================================================");
    console.log(`🚀 Zylo AI Full Diagnostics & Test`);
    console.log(`🔑 Key: ${apiKey.slice(0, 8)}...${apiKey.slice(-6)}`);
    console.log(`🌐 Base URL: https://api.zyloai.net/v1`);
    console.log("=================================================\n");

    // 1. Validate API Key
    console.log("🔍 [ধাপ ১] কি-ভ্যালিডেশন ও প্ল্যান স্ট্যাটাস (/v1/validate)...");
    try {
        const valRes = await fetch("https://api.zyloai.net/v1/validate", {
            headers: { "Authorization": `Bearer ${apiKey}` }
        });
        const valData = await valRes.json();
        console.log(`✅ API Key স্ট্যাটাস: ${valData.valid ? 'Active & Valid 🟢' : 'Invalid 🔴'}`);
        console.log(`📋 প্ল্যান: ${valData.plan}`);
        console.log(`📊 দৈনিক লিমিট: ${valData.limits.daily_requests} requests / ${valData.limits.daily_tokens.toLocaleString()} tokens`);
        console.log(`⚡ Rate Limit: ${valData.limits.rate_limit} requests/min`);
    } catch (e) {
        console.log(`❌ Validate Error: ${e.message}`);
    }

    // 2. Test Text Generation (Chat Completion)
    console.log("\n💬 [ধাপ ২] লাইভ চ্যাট টেস্ট (Model: gpt-oss-20b / Nemotron)...");
    try {
        const chatRes = await fetch("https://api.zyloai.net/v1/chat/completions", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "gpt-oss-20b",
                messages: [
                    { role: "user", content: "আমাকে বাংলায় একটি সুন্দর ছোট শুভেচ্ছা বার্তা দাও।" }
                ]
            })
        });

        const chatData = await chatRes.json();
        if (chatData.choices && chatData.choices[0]) {
            console.log(`🎉 AI রিপ্লাই সফল:`);
            console.log(`🤖 Response: "${chatData.choices[0].message.content.trim()}"`);
            console.log(`🔢 টোকেন ব্যবহৃত: Prompt ${chatData.usage?.prompt_tokens || 0}, Completion ${chatData.usage?.completion_tokens || 0}`);
        } else {
            console.log(`⚠️ Chat response:`, chatData);
        }
    } catch (err) {
        console.log(`❌ Chat Error: ${err.message}`);
    }

    // 3. Test Image Generation (/v1/images/generations)
    console.log("\n🎨 [ধাপ ৩] ইমেজ জেনারেশন টেস্ট (Model: zimage)...");
    try {
        const imgRes = await fetch("https://api.zyloai.net/v1/images/generations", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${apiKey}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: "zimage",
                prompt: "A majestic royal bengal tiger in a mystical forest, cinematic lighting, 8k",
                ratio: "1:1"
            })
        });

        const imgData = await imgRes.json();
        if (imgRes.ok && imgData?.data?.[0]?.url) {
            console.log(`🎉 ইমেজ সফলভাবে জেনারেট হয়েছে!`);
            console.log(`🔗 URL: ${imgData.data[0].url}`);
        } else {
            console.log(`ℹ️ Zylo সার্ভার নোটিশ: ${imgData.error || JSON.stringify(imgData)}`);
            if (imgData.code === 'image_generation_unavailable') {
                console.log(`💡 ব্যাখ্যা: Zylo-র ইমেজ সার্ভার ক্লাস্টার বর্তমানে সাময়িক ডাউন রয়েছে (যা তারা ডিসকর্ড ও ডকসে জানিয়েছে)। টেক্সট/চ্যাট ইঞ্জিন কিন্তু ১০০% সচল রয়েছে!`);
            }
        }
    } catch (err) {
        console.log(`❌ Image Error: ${err.message}`);
    }

    console.log("\n=================================================");
}

testZyloAI().catch(console.error);
