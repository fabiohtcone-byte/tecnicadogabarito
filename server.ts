/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Increase payload limit to support pasted/uploaded PDFs and high-res images
  app.use(express.json({ limit: '25mb' }));

  app.post('/api/extract-gabarito', async (req, res) => {
    try {
      const { mimeType, base64Data, rawText } = req.body as {
        mimeType?: string;
        base64Data?: string;
        rawText?: string;
      };

      if (!process.env.GEMINI_API_KEY) {
        res.status(500).json({
          error:
            'Chave GEMINI_API_KEY não encontrada no servidor. Verifique o painel Settings > Secrets.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const promptText = `Você é um extrator preciso de gabaritos de provas e simulados (Técnica do Gabarito).
Analise o documento/imagem/texto enviado e extraia o gabarito de TODAS as questões encontradas, PRESERVANDO EXATAMENTE o número original de cada questão exibido no gabarito (por exemplo, se o gabarito for das questões 21 a 70, retorne question: 21 até question: 70, sem renumerar para 1).
Para cada questão encontrada (números de 1 a 200):
- Identifique o número exato da questão conforme aparece no gabarito.
- Identifique a letra correta do gabarito (A, B, C, D ou E).
- Caso a imagem ou PDF também mostre anotações de traços verticais (dúvidas) ou cruzes (eliminadas) em alguma questão, liste as letras com traço vertical em "verticalStrokes" e as letras com cruz em "crosses".
- Se for um gabarito oficial tradicional (ex: 1-A, 2-C, 3-B... ou 21-B, 22-A... ou tabela de respostas), defina a letra correspondente em "answer" (A, B, C, D ou E).`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (base64Data && mimeType) {
        parts.push({
          inlineData: {
            mimeType,
            data: base64Data,
          },
        });
      }

      if (rawText && rawText.trim().length > 0) {
        parts.push({
          text: `Texto colado pelo usuário:\n${rawText}\n\n${promptText}`,
        });
      } else {
        parts.push({ text: promptText });
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                description: 'Lista de questões extraídas preservando a numeração original do gabarito (1 a 200).',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: {
                      type: Type.INTEGER,
                      description: 'Número exato da questão conforme o gabarito (1 a 200).',
                    },
                    answer: {
                      type: Type.STRING,
                      description: 'Letra do gabarito da questão: A, B, C, D ou E.',
                    },
                    verticalStrokes: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Letras marcadas com traço vertical (|) caso visíveis.',
                    },
                    crosses: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Letras eliminadas com cruz (+) caso visíveis.',
                    },
                  },
                  required: ['question', 'answer'],
                },
              },
              summary: {
                type: Type.STRING,
                description: 'Breve resumo das respostas identificadas.',
              },
            },
            required: ['items'],
          },
        },
      });

      const jsonText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(jsonText);
      res.json(parsed);
    } catch (error: unknown) {
      console.error('Erro ao extrair gabarito:', error);
      const message =
        error instanceof Error ? error.message : 'Erro desconhecido ao processar o gabarito.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
