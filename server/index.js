import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import ffmpegPath from 'ffmpeg-static'
import ffmpeg from 'fluent-ffmpeg'
import { v4 as uuidv4 } from 'uuid'
import OpenAI from 'openai'
import { Low } from 'lowdb'
import { JSONFile } from 'lowdb/node'
import { generateEvaluationPdf } from './pdfGenerator.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// ==================== DATABASE SETUP ====================
const dbFile = path.join(__dirname, 'db.json')
const adapter = new JSONFile(dbFile)
const db = new Low(adapter, { evaluations: [] })
await db.read()
// =======================================================

ffmpeg.setFfmpegPath(ffmpegPath)

const app = express()
app.use(cors())
app.use(express.json())

// ==================== RATE LIMITING ====================
const RATE_LIMIT_REQUESTS_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE || 20)
const RATE_LIMIT_WINDOW_MS = 60 * 1000 // 1 minuto

class RateLimiter {
  constructor(maxRequests, windowMs) {
    this.maxRequests = maxRequests
    this.windowMs = windowMs
    this.requests = []
  }

  canMakeRequest() {
    const now = Date.now()
    this.requests = this.requests.filter((time) => now - time < this.windowMs)
    if (this.requests.length < this.maxRequests) {
      this.requests.push(now)
      return { allowed: true, waitTime: 0 }
    }
    const oldestRequest = this.requests[0]
    const waitTime = this.windowMs - (now - oldestRequest)
    return { allowed: false, waitTime: Math.ceil(waitTime / 1000) }
  }

  async waitIfNeeded() {
    const { allowed, waitTime } = this.canMakeRequest()
    if (!allowed) {
      await new Promise((resolve) => setTimeout(resolve, waitTime * 1000))
      return this.waitIfNeeded()
    }
  }
}

const rateLimiter = new RateLimiter(RATE_LIMIT_REQUESTS_PER_MINUTE, RATE_LIMIT_WINDOW_MS)

// ==================== RETRY COM BACKOFF ====================
const MAX_RETRIES = 3
const INITIAL_BACKOFF_MS = 1000
const MAX_BACKOFF_MS = 30000

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function retryWithBackoff(fn, retries = MAX_RETRIES) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn()
    } catch (error) {
      lastError = error
      const isRateLimit = error.status === 429 || error.message?.includes('rate limit')
      if (attempt < retries) {
        const baseDelay = Math.min(INITIAL_BACKOFF_MS * Math.pow(2, attempt), MAX_BACKOFF_MS)
        const jitter = Math.random() * 0.3 * baseDelay
        const delay = isRateLimit ? baseDelay * 2 : baseDelay + jitter
        console.log(`Tentativa ${attempt + 1} falhou. Tentando novamente em ${Math.round(delay)}ms...`)
        await sleep(delay)
      }
    }
  }
  throw lastError
}

// ==================== FILA DE PROCESSAMENTO ====================
class EvaluationQueue {
  constructor(database) {
    this.db = database
    this.queue = []
    this.processing = false
  }

  async add(jobId, taskFn, frames) {
    await this.db.read()
    const existing = this.db.data.evaluations.find((e) => e.id === jobId)

    if (existing?.status !== 'failed') {
      console.warn(`Job ${jobId} já existe com status ${existing?.status}. Não será adicionado novamente.`)
      return
    }

    if (existing?.status === 'failed') {
      existing.status = 'pending'
      existing.createdAt = new Date().toISOString()
      delete existing.result
      delete existing.error
    } else {
      this.db.data.evaluations.push({
        id: jobId,
        frames,
        status: 'pending',
        createdAt: new Date().toISOString(),
      })
    }

    await this.db.write()

    return new Promise((resolve, reject) => {
      this.queue.push({ jobId, taskFn, resolve, reject })
      this.processQueue()
    })
  }

  async _updateJobStatus(jobId, status, data = {}) {
    await this.db.read();
    const evaluation = this.db.data.evaluations.find((e) => e.id === jobId);
    if (evaluation) {
      evaluation.status = status;
      Object.assign(evaluation, data);
      await this.db.write();
    }
    return evaluation;
  }

  async _processJob({ jobId, taskFn, resolve, reject }) {
    try {
      const evaluation = await this._updateJobStatus(jobId, 'processing');
      if (!evaluation) throw new Error('Avaliação não encontrada no DB durante o processamento.');
      
      console.log(`Processando avaliação: ${jobId}`);
      await rateLimiter.waitIfNeeded();
      
      const result = await retryWithBackoff(taskFn);
      
      await this._updateJobStatus(jobId, 'completed', {
        result: result.result,
        completedAt: new Date().toISOString(),
      });

      resolve(result);
    } catch (error) {
      console.error(`Erro ao processar ${jobId}:`, error);
      await this._updateJobStatus(jobId, 'failed', { error: error.message });
      reject(error);
    }
  }

  async processQueue() {
    if (this.processing || this.queue.length === 0) return

    this.processing = true

    while (this.queue.length > 0) {
      const job = this.queue.shift()
      await this._processJob(job);
    }

    this.processing = false
  }

  async getStatus(jobId) {
    await this.db.read()
    return this.db.data.evaluations.find((e) => e.id === jobId) || { status: 'not_found' }
  }
}

const evaluationQueue = new EvaluationQueue(db)

const uploadsDir = path.join(__dirname, 'uploads')
const framesDir = path.join(__dirname, 'frames')
fs.mkdirSync(uploadsDir, { recursive: true })
fs.mkdirSync(framesDir, { recursive: true })

app.use('/frames', express.static(framesDir))

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
})
const upload = multer({ storage })

app.post('/upload', upload.single('video'), async (req, res) => {
  try {
    const videoPath = req.file?.path
    const intervalSec = Number(req.body?.intervalSec || 1)
    if (!videoPath) return res.status(400).json({ error: 'Video ausente' })
    const id = uuidv4()
    const outDir = path.join(framesDir, id)
    fs.mkdirSync(outDir, { recursive: true })

    const fpsExpr = `fps=1/${Math.max(1, intervalSec)}`
    const outputPattern = path.join(outDir, 'frame-%04d.jpg')

    await new Promise((resolve, reject) => {
      ffmpeg(videoPath)
        .outputOptions(['-vf', fpsExpr, '-qscale:v', '2'])
        .output(outputPattern)
        .on('end', resolve)
        .on('error', reject)
        .run()
    })

    const files = fs.readdirSync(outDir).filter((f) => /\.jpg$/i.test(f)).sort()
    const baseUrl = `${req.protocol}://${req.get('host')}`
    const frames = files.map((f) => `${baseUrl}/frames/${id}/${f}`)
    res.json({ id, frames })
  } catch (e) {
    console.error('Falha ao extrair frames:', e);
    res.status(500).json({ error: 'Falha ao extrair frames' })
  }
})

function prepareEvaluationPayload(id, maxFrames) {
    const outDir = path.join(framesDir, id);
    if (!fs.existsSync(outDir)) throw new Error('frames não encontrados');

    const files = fs.readdirSync(outDir).filter((f) => /\.jpg$/i.test(f)).sort().slice(0, Math.max(1, Number(maxFrames)));

    const images = files.map((f) => {
        const p = path.join(outDir, f);
        const b64 = fs.readFileSync(p).toString('base64');
        return { filename: f, base64: b64 };
    });

    const promptText = 'Você é um especialista em avaliação de veículos. Analise estas imagens de um veículo e avalie seu estado de conservação...'; // Abridged for brevity

    return [
        { type: 'text', text: promptText },
        ...images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:image/jpeg;base64,${img.base64}` },
        })),
    ];
}

async function callOpenAI(apiKey, content) {
    const client = new OpenAI({ apiKey });
    return client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
            {
                role: 'system',
                content: 'Você é um especialista em avaliação de veículos e inspeção veicular. Responda APENAS em JSON válido.',
            },
            { role: 'user', content },
        ],
        temperature: 0.2,
    });
}

function parseOpenAIResponse(raw) {
    try {
        let parsed = JSON.parse(raw);
        if (parsed.raw && typeof parsed.raw === 'string') {
            try {
                const nestedParsed = JSON.parse(parsed.raw);
                parsed = { ...parsed, ...nestedParsed };
                delete parsed.raw;
            } catch (nestedError) {
                console.warn('Falha ao parsear JSON aninhado, ignorando:', nestedError.message);
            }
        }
        return parsed;
    } catch (parseError) {
        console.warn('Falha no parse inicial do JSON, tentando fallback com regex:', parseError.message);
        const jsonMatch = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/) || raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
            try {
                return JSON.parse(jsonMatch[1] || jsonMatch[0]);
            } catch (matchError) {
                console.warn('Falha ao parsear JSON de regex, retornando erro:', matchError.message);
                return { raw, error: 'Não foi possível parsear o JSON retornado' };
            }
        }
        return { raw, error: 'Resposta não contém JSON válido' };
    }
}

async function executeEvaluation(id, maxFrames) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('OPENAI_API_KEY ausente');

    const content = prepareEvaluationPayload(id, maxFrames);
    const completion = await callOpenAI(apiKey, content);
    
    const rawResponse = completion.choices?.[0]?.message?.content || '';
    const parsedResult = parseOpenAIResponse(rawResponse);
    
    const files = fs.readdirSync(path.join(framesDir, id)).filter((f) => /\.jpg$/i.test(f)).sort();

    return { id, files, result: parsedResult };
}

// Endpoint para adicionar avaliação na fila
app.post('/evaluate', async (req, res) => {
  try {
    const { id, maxFrames = 12 } = req.body || {}
    if (!id) return res.status(400).json({ error: 'id ausente' })

    const outDir = path.join(framesDir, id)
    if (!fs.existsSync(outDir)) {
      return res.status(404).json({ error: 'Frames para o ID fornecido não encontrados.' })
    }

    const files = fs.readdirSync(outDir).filter((f) => /\.jpg$/i.test(f)).sort()
    const baseUrl = `${req.protocol}://${req.get('host')}`
    const frames = files.map((f) => `${baseUrl}/frames/${id}/${f}`)

    evaluationQueue.add(id, () => executeEvaluation(id, maxFrames), frames).catch((error) => {
      console.error('Erro ao adicionar avaliação na fila (tratado):', error);
    })

    res.status(202).json({ 
      message: 'Avaliação adicionada à fila',
      jobId: id,
    })
  } catch (e) {
    console.error('Erro ao adicionar avaliação na fila:', e)
    res.status(500).json({ error: 'Falha ao adicionar avaliação na fila' })
  }
})

// Endpoint para verificar status da avaliação (polling)
app.get('/evaluate/:id', async (req, res) => {
  try {
    const { id } = req.params
    const evaluation = await evaluationQueue.getStatus(id)
    
    if (evaluation.status === 'not_found') {
      return res.status(404).json({ error: 'Avaliação não encontrada' })
    }
    
    res.json(evaluation)
  } catch (e) {
    console.error('Erro ao verificar status:', e)
    res.status(500).json({ error: 'Falha ao verificar status' })
  }
})

// Endpoint para listar todas as avaliações
app.get('/evaluations', async (req, res) => {
  try {
    await db.read()
    const evaluations = db.data.evaluations.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json(evaluations);
  } catch (e) {
    console.error('Erro ao listar avaliações:', e);
    res.status(500).json({ error: 'Falha ao listar avaliações' });
  }
});

// Endpoint para download do PDF
app.get('/evaluate/:id/pdf', async (req, res) => {
  try {
    const { id } = req.params;
    const evaluation = await evaluationQueue.getStatus(id);

    if (evaluation.status === 'not_found') {
      return res.status(404).json({ error: 'Avaliação não encontrada' });
    }

    if (evaluation.status !== 'completed') {
      return res.status(422).json({ error: 'A avaliação ainda não foi concluída.' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="laudo-${id}.pdf"`);

    generateEvaluationPdf(evaluation, framesDir, res);

  } catch (e) {
    console.error('Erro ao gerar PDF:', e);
    res.status(500).json({ error: 'Falha ao gerar o laudo em PDF' });
  }
});

const port = Number(process.env.PORT || 5000)
app.listen(port, () => {})