'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
const agentJs = fs.readFileSync(path.join(ROOT, 'src/main/agent.js'), 'utf8');
const sysPromptJs = require(path.join(ROOT, 'src/main/systemPrompt.js'));
const phoneAgentKt = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/brief/desktop/PhoneAgentRunner.kt'), 'utf8');
const examJsSrc = fs.readFileSync(path.join(ROOT, 'assets/practice-exam.js'), 'utf8');
const examCssSrc = fs.readFileSync(path.join(ROOT, 'assets/practice-exam.css'), 'utf8');
const liquidJsSrc = fs.readFileSync(path.join(ROOT, 'assets/liquid-slide.js'), 'utf8');
const liquidCssSrc = fs.readFileSync(path.join(ROOT, 'assets/liquid-slide.css'), 'utf8');

// 1. Load assets/practice-exam.js in a clean VM sandbox
const sandbox = {
  window: {},
  document: {
    readyState: 'complete',
    createElement: () => ({ setAttribute() {}, addEventListener() {}, appendChild() {}, querySelector: () => null, classList: { add() {}, remove() {}, toggle() {} }, style: {} }),
    getElementById: () => null,
    body: { appendChild() {} }
  },
  requestAnimationFrame: (fn) => fn(),
  console
};
vm.createContext(sandbox);
vm.runInContext(examJsSrc, sandbox, { filename: 'assets/practice-exam.js' });
const examApi = sandbox.window.BriefPracticeExam;
assert(examApi && typeof examApi.extractExamsFromText === 'function', 'BriefPracticeExam API must be exported on window');

// 2. Complete Arabic RTL Practice Exam extraction + LaTeX backslash JSON recovery
const arabicSample = 'إليك اختبار تدريبي مكوّن من سؤالين:\n' +
  '<brief_exam title="اختبار مركزي تجريبي - رياضيات ثالث متوسط" lang="ar" subject="رياضيات">\n' +
  '{"title":"اختبار مركزي تجريبي - رياضيات","lang":"ar","rtl":true,"questions":[{"id":1,"topic":"الدوال","prompt":"ما قيمة $\\frac{4}{2}$؟","choices":[{"label":"A","text":"1","explanation":"خطأ"},{"label":"B","text":"2","explanation":"صحيح لأن 4÷2=2"},{"label":"C","text":"3","explanation":"خطأ"},{"label":"D","text":"4","explanation":"خطأ"}],"correctIndex":1,"hint":"اقسم 4 على 2"}],"flashcards":[{"front":"الدالة","back":"كل مدخلة ترتبط بمخرجة واحدة فقط"}],"studyGuide":{"overview":"ملخص شامل","sections":[{"heading":"المعادلات","points":["اعزل المتغير"],"formula":"$$y=mx+b$$"}]}}\n' +
  '</brief_exam>\nبالتوفيق!';
const exRes = examApi.extractExamsFromText(arabicSample);
assert(!exRes.cleanChatText.includes('<brief_exam') && !exRes.cleanChatText.includes('"choices"'), 'Clean chat text must strip <brief_exam> raw JSON');
assert.strictEqual(exRes.exams.length, 1, 'Should extract 1 complete exam');
assert.strictEqual(exRes.exams[0].complete, true);
assert.strictEqual(exRes.exams[0].rtl, true, 'Arabic exam must auto-detect rtl=true');
assert.strictEqual(exRes.exams[0].questions.length, 1);
assert.strictEqual(exRes.exams[0].questions[0].correctIndex, 1);
assert.strictEqual(exRes.exams[0].flashcards.length, 1);
assert.strictEqual(exRes.exams[0].studyGuide.sections.length, 1);

// 3. Streaming partial <brief_exam> must produce generating card metadata cleanly
const partialSample = 'Generating...\n<brief_exam title="Biology Practice Exam" lang="en">\n{"title":"Biology","questions":[{"prompt":"What is DNA?"},{"prompt":"What is ATP?"';
const partialRes = examApi.extractExamsFromText(partialSample);
assert.strictEqual(partialRes.exams.length, 1);
assert.strictEqual(partialRes.exams[0].complete, false);
assert.strictEqual(partialRes.exams[0].partialQuestionCount, 2);
assert(!partialRes.cleanChatText.includes('<brief_exam'), 'Partial exam tag must be stripped from chat prose');

// 4. Verify Chat-Only prompt rules & Direct-Answer-First (NOT in Work mode)
const chatSys = sysPromptJs.buildChatSystemPrompt({ thinkingLevel: 'medium', modelId: 'gemini-4-hydrogen' });
const workSys = sysPromptJs.buildWorkSystemPrompt({
  screen: { describe: () => '1080p' },
  automation: { name: 'test' },
  cuActive: false,
  permissionMode: 'ask',
  mcpServers: [],
  openWindows: [],
  openTabs: []
});
assert(chatSys.includes('DIRECT ANSWER FIRST') && chatSys.includes('<brief_exam>'), 'Chat system prompt must require Direct Answer First and <brief_exam>');
assert(!workSys.includes('<brief_exam>'), 'Work system prompt must keep <brief_exam> strictly in Chat-Only mode');
assert(agentJs.includes('PRACTICE_EXAM_RE') && agentJs.includes('isPracticeExamReq'), 'agent.js must auto-detect Practice Exams and trigger live web search');
assert(phoneAgentKt.includes('isPracticeExamReq') && phoneAgentKt.includes('<brief_exam'), 'Android PhoneAgentRunner.kt must support Practice Exams with auto web search');

// 5. Verify fast streaming cadence, Liquid Glass slide animations, Live Mode FLIP mic glide, and v2.7.5 SVG cards
assert(appHtml.includes('Math.max(16, Math.min(84,') && appHtml.includes('setTimeout(pumpStreamTyping, 14)'), 'app.html must stream replies fast');
assert(appHtml.includes('assets/practice-exam.css') && appHtml.includes('assets/practice-exam.js'), 'app.html must include Practice Exam assets');
assert(appHtml.includes('assets/liquid-slide.css') && appHtml.includes('assets/liquid-slide.js'), 'app.html must include Liquid Slide assets');
assert(appHtml.includes('BriefLiveTransition.enter') && appHtml.includes('BriefLiveTransition.exit'), 'app.html must invoke Live Mode mic FLIP transition on enter and exit');
assert(examCssSrc.includes('brief-exam-chat-card') && examCssSrc.includes('bex-fc-card.is-flipped'), 'practice-exam.css must define exam card & 3D flip flashcards');
assert(liquidCssSrc.includes('liquidBubbleWiggle') && liquidCssSrc.includes('liquidThumbWiggle') && liquidCssSrc.includes('live-composer-exiting'), 'liquid-slide.css must define liquid glass bubble wiggle & Live composer fade');
assert(liquidJsSrc.includes('BriefLiquidSlide') && liquidJsSrc.includes('BriefLiveTransition'), 'liquid-slide.js must export BriefLiquidSlide and BriefLiveTransition');

for (const svgName of ['news-v275-practice-exam.svg', 'news-v275-liquid-live.svg', 'news-v275-security-speed.svg']) {
  for (const dir of ['assets', 'docs/assets', 'download-site/public/assets']) {
    assert(fs.existsSync(path.join(ROOT, dir, svgName)), `Missing ${dir}/${svgName}`);
  }
}

console.log('Practice Exam, Fast Direct Answers, Liquid Slide & Live Mic Morph tests passed (v2.7.5).');
