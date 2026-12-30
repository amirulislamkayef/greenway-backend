import { Router } from 'express';
import { GoogleGenAI } from '@google/genai';
import { WasteCategory } from '../../models/index.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok } from '../../utils/helpers.js';

const router = Router();
const hits = new Map();
function rateLimit(req) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < 60000);
  if (arr.length >= 20) throw httpError(429, 'Too many AI requests. Please wait a minute and try again.');
  arr.push(now); hits.set(key, arr);
}

const KB = [
  [/plastic/i, 'Plastic recycling: plastics are collected, sorted by resin type, washed, shredded into flakes, melted and pelletised into recycled plastic raw material used for new products. Rinsing containers and removing labels helps. greenWay accepts plastic bottles, containers and packaging — check the Waste Categories page for live prices.'],
  [/paper|cardboard/i, 'Paper recycling: paper is pulped with water, screened to remove ink and staples, cleaned and reformed into new paper. Cardboard boxes should be flattened and kept dry. greenWay accepts newspapers, cardboard and office paper.'],
  [/glass/i, 'Glass recycling: glass is crushed into cullet, melted at high temperature and moulded into new bottles and jars. Glass can be recycled endlessly without losing quality. Rinse jars/bottles and remove lids before pickup.'],
  [/metal|aluminium|aluminum|steel|can/i, 'Metal recycling: metals are sorted (often magnetically/electrically), cleaned, shredded and melted in furnaces to form new metal products. Aluminium cans save ~95% of the energy needed for new aluminium. greenWay accepts metal cans and scrap.'],
  [/organic|food|kitchen/i, 'Organic waste (food scraps, leaves) is composted: microbes break it down into nutrient-rich compost for soil. Keep organics separate from plastics to avoid contamination.'],
  [/categor|accept|what.*(waste|collect)/i, 'greenWay collects categories managed by our admin team — open the Waste Categories page (/waste-categories) to see the current list with prices per kg. Common categories include Plastic, Paper, Glass, Metal and Organic waste.'],
  [/how.*(request|book|pickup|collection)|process|workflow/i, 'How greenWay works: 1) Register and request a pickup with estimated weights. 2) Admin approves and assigns an operator. 3) Operator confirms a pickup time and collects the waste, recording actual weights. 4) You pay the final fee (actual weight × category price) online. 5) The operator sorts recyclable/non-recyclable waste and completes the request.'],
  [/reduce|tip|zero waste/i, 'Waste-reduction tips: refuse single-use plastics, carry a reusable bottle/bag, buy in bulk, repair before replacing, compost food scraps, and sort recyclables so they are not contaminated.'],
];
function fallback(message) {
  for (const [re, text] of KB) if (re.test(message)) return text;
  return 'I can help with waste categories greenWay accepts, how plastic/paper/glass/metal/organic waste is recycled, how pickup requests work, and waste-reduction tips. Try asking: "How is plastic recycled?" or "How do I request a pickup?"';
}

const SYSTEM = `You are the greenWay AI Assistant, a helpful recycling guide for the greenWay Smart Waste Collection platform.
Explain waste categories, how plastic/paper/glass/metal/organic waste is recycled, which waste greenWay accepts, and how collection requests work (request -> admin approval & operator assignment -> scheduled pickup -> actual weight recorded -> final fee -> online payment -> sorting/recycling -> completed).
Never invent collection records, payments, prices, or platform statistics. If asked about live prices, direct the user to the Waste Categories page. Keep answers concise and practical.`;

router.post('/chat', asyncHandler(async (req, res) => {
  rateLimit(req);
  const message = String(req.body.message || '').trim();
  if (!message) throw httpError(400, 'message is required');
  if (message.length > 2000) throw httpError(400, 'Message is too long');
  const history = Array.isArray(req.body.history) ? req.body.history.slice(-10) : [];
  if (!process.env.GEMINI_API_KEY) return ok(res, { reply: fallback(message), source: 'knowledge-base' });
  try {
    const cats = await WasteCategory.find({ isActive: true }).select('name pricePerKg').lean().catch(() => []);
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const model = process.env.GEMINI_AI_MODEL || 'gemini-3.5-flash-lite';
    const contents = [
      ...history.filter(h => h && typeof h.text === 'string').map(h => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text.slice(0, 2000) }] })),
      { role: 'user', parts: [{ text: message }] },
    ];
    const result = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: SYSTEM + (cats.length ? `\nCurrently active categories with prices (per kg): ${cats.map(c => `${c.name} ($${c.pricePerKg}/kg)`).join(', ')}.` : ''),
        maxOutputTokens: 700,
      },
    });
    const text = result.text?.trim();
    if (!text) throw new Error('Empty AI response');
    ok(res, { reply: text, source: 'gemini' });
  } catch (e) {
    ok(res, { reply: fallback(message), source: 'knowledge-base' });
  }
}));

export default router;
