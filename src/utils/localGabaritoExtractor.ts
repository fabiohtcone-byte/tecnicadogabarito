/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import Tesseract, { PSM } from 'tesseract.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedItem {
  question: number;
  answer: string;
  verticalStrokes?: string[];
  crosses?: string[];
}

export const MAX_SUPPORTED_QUESTIONS = 70;
export const MAX_QUESTION_NUMBER = 200;

/**
 * Analisa texto extraído de um PDF, OCR de Imagem ou texto colado
 * para identificar o gabarito das questões (números de 1 até maxQuestionNumber, padrão 200) (A, B, C, D ou E).
 * Preserva o número exato de cada questão (ex: 21 a 70) e evita falsos positivos em títulos como "EDITAL Nº 2" ou "1 a 28".
 */
export function parseGabaritoText(
  rawText: string,
  maxQuestionNumber: number = MAX_QUESTION_NUMBER
): ExtractedItem[] {
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[—–]/g, '-')
    // Remove expressões de cabeçalho comuns que causam falsos positivos (ex: "1 a 28", "Edital nº 2 - T...")
    .replace(/\b\d+\s+a\s+\d+\b/gi, ' ')
    .replace(/EDITAL\s+N[º°o]?\s*\d+/gi, ' ')
    .replace(/PROVA\s+\d+/gi, ' ')
    // Corrige erros comuns de OCR em números de questões
    .replace(/\b0I\b/gi, '01')
    .replace(/\b0l\b/gi, '01')
    .replace(/\b1O\b/gi, '10')
    .replace(/\bIO\b/gi, '10')
    .replace(/\b2O\b/gi, '20')
    .replace(/\b3O\b/gi, '30')
    .replace(/\b4O\b/gi, '40')
    .replace(/\b5O\b/gi, '50')
    .replace(/\b6O\b/gi, '60')
    .replace(/\b7O\b/gi, '70')
    .replace(/\b8O\b/gi, '80')
    .replace(/\b9O\b/gi, '90')
    // Corrige leituras de OCR em que o número da questão virou texto (ex: "1n- E" → "11- E",
    // "U- A" → "11- A"). A correção é contextual: só aplica quando seguida de separador + letra A-E,
    // para não afetar palavras legítimas do texto.
    .replace(/\b(?:1[nlIi]|ln|In|Il|lI|ll|U)\b(?=\s*[\.\-\:\=\)\|]\s*[A-E]\b)/gi, '11');

  // 1) Padrão explícito com separador obrigatório (-, ., :, =, ), |):
  // Ex: "21 - B", "46 - A", "70 - E", "Q01: C", "1) E"
  const strictMap = new Map<number, string>();
  const strictSeparatorRegex =
    /(?:Q(?:UEST[ÃA]O)?\.?\s*)?\b0?([1-9]|[1-9][0-9]|1[0-9]{2}|200)\b\s*[\.\-\:\=\)\|]+\s*\b([A-E])\b/gi;
  let match: RegExpExecArray | null;
  while ((match = strictSeparatorRegex.exec(normalized)) !== null) {
    const qNum = parseInt(match[1], 10);
    const letter = match[2].toUpperCase();
    if (qNum >= 1 && qNum <= maxQuestionNumber && !strictMap.has(qNum)) {
      strictMap.set(qNum, letter);
    }
  }

  // 2) Padrão com espaço simples, exigindo que a letra seja MAIÚSCULA (A-E)
  const spaceMap = new Map<number, string>(strictMap);
  const uppercaseSpaceRegex =
    /(?:Q(?:UEST[ÃA]O)?\.?\s*)?\b0?([1-9]|[1-9][0-9]|1[0-9]{2}|200)\b[\.\-\:\=\)\|\s]{1,4}\b([A-E])\b/g;
  while ((match = uppercaseSpaceRegex.exec(normalized)) !== null) {
    const qNum = parseInt(match[1], 10);
    const letter = match[2];
    if (qNum >= 1 && qNum <= maxQuestionNumber && !spaceMap.has(qNum)) {
      spaceMap.set(qNum, letter);
    }
  }

  // 3) Padrão de tabela horizontal de gabarito (múltiplas linhas de números seguidas de linhas de letras):
  // Linha 1: 21 22 23 ... 40
  // Linha 2: B  E  C  ... C
  const tableMap = new Map<number, string>();
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  for (let i = 0; i < lines.length - 1; i++) {
    const nums = lines[i].match(/\b0?([1-9]|[1-9][0-9]|1[0-9]{2}|200)\b/g);
    const lets = lines[i + 1].toUpperCase().match(/\b[A-E]\b/g);
    if (nums && lets && nums.length >= 3 && lets.length >= Math.min(nums.length, 3)) {
      const pairCount = Math.min(nums.length, lets.length);
      for (let idx = 0; idx < pairCount; idx++) {
        const qNum = parseInt(nums[idx], 10);
        const letter = lets[idx];
        if (qNum >= 1 && qNum <= maxQuestionNumber && letter) {
          tableMap.set(qNum, letter);
        }
      }
    }
  }

  let bestMap = strictMap;
  if (tableMap.size > bestMap.size) {
    bestMap = tableMap;
  }
  if (spaceMap.size > bestMap.size && strictMap.size < 5) {
    bestMap = spaceMap;
  }

  if (bestMap.size >= 3) {
    return Array.from(bestMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([question, answer]) => ({ question, answer }));
  }

  // 4) Padrão de sequência direta de letras A-E digitadas pelo usuário (ex: "E B B A C C D E B A")
  const standaloneLetters = normalized
    .toUpperCase()
    .split(/[\s,;:\-\|\(\)\[\]\/]+/)
    .filter((tok) => /^[A-E]$/.test(tok));

  if (
    bestMap.size === 0 &&
    standaloneLetters.length >= 1 &&
    standaloneLetters.length <= 75
  ) {
    const items: ExtractedItem[] = [];
    standaloneLetters.slice(0, MAX_SUPPORTED_QUESTIONS).forEach((ans, idx) => {
      items.push({ question: idx + 1, answer: ans });
    });
    return items;
  }

  if (bestMap.size > 0) {
    return Array.from(bestMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([question, answer]) => ({ question, answer }));
  }

  return [];
}

/**
 * Ordena os itens de texto de uma página PDF pela posição visual (de cima para baixo, da esquerda para a direita).
 */
function sortPdfTextItemsVisually(items: Array<{ str: string; x: number; y: number }>): string {
  const sortedByY = [...items].sort((a, b) => b.y - a.y);
  const rows: Array<{ y: number; items: Array<{ str: string; x: number }> }> = [];

  for (const item of sortedByY) {
    if (!item.str.trim()) continue;
    const existingRow = rows.find((r) => Math.abs(r.y - item.y) <= 4.5);
    if (existingRow) {
      existingRow.items.push({ str: item.str, x: item.x });
    } else {
      rows.push({ y: item.y, items: [{ str: item.str, x: item.x }] });
    }
  }

  const lines = rows.map((row) => {
    row.items.sort((a, b) => a.x - b.x);
    return row.items.map((it) => it.str.trim()).join(' ');
  });

  return lines.join('\n');
}

/**
 * Extrai o gabarito de um arquivo PDF diretamente no navegador usando pdfjs-dist,
 * preservando a numeração real das questões (ex: 1..70 ou 21..70).
 */
export async function extractGabaritoFromPdfLocal(
  file: File,
  maxQuestionNumber: number = MAX_QUESTION_NUMBER
): Promise<ExtractedItem[]> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';

  const maxPages = Math.min(pdf.numPages, 12);
  for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const positionedItems: Array<{ str: string; x: number; y: number }> = [];
    for (const item of textContent.items) {
      if ('str' in item && Array.isArray(item.transform)) {
        positionedItems.push({
          str: item.str,
          x: Number(item.transform[4]) || 0,
          y: Number(item.transform[5]) || 0,
        });
      }
    }

    const pageOrderedText = sortPdfTextItemsVisually(positionedItems);
    fullText += pageOrderedText + '\n';

    const currentParsed = parseGabaritoText(fullText, maxQuestionNumber);
    if (currentParsed.length >= MAX_SUPPORTED_QUESTIONS) {
      return currentParsed;
    }
  }

  const parsedFromText = parseGabaritoText(fullText, maxQuestionNumber);
  if (parsedFromText.length > 0) {
    return parsedFromText;
  }

  // Se o PDF for uma imagem escaneada (sem texto selecionável), renderiza a página 1 em canvas e analisa
  const firstPage = await pdf.getPage(1);
  const viewport = firstPage.getViewport({ scale: 2.0 });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    await firstPage.render({ canvasContext: ctx, viewport, canvas }).promise;
    const dataUrl = canvas.toDataURL('image/png');
    return extractGabaritoFromImageLocal(dataUrl, maxQuestionNumber);
  }

  return [];
}

/**
 * Analisa uma imagem de gabarito:
 * 1) Tabela horizontal em blocos (ex: 1..20, 21..40, 41..60)
 * 2) Lista vertical em colunas (ex: 21 - B | 46 - A até 70 - E)
 * 3) OCR via Tesseract.js
 * 4) Grade visual 10x5 com círculos vermelhos
 */
/**
 * Mescla duas listas de itens extraídos, unindo por número da questão.
 * Itens da lista `primary` (OCR por faixas, mais confiável por linha) prevalecem em conflitos.
 */
function mergeExtractedItems(
  primary: ExtractedItem[],
  secondary: ExtractedItem[]
): ExtractedItem[] {
  if (primary.length === 0) return secondary;
  if (secondary.length === 0) return primary;
  const map = new Map<number, string>();
  for (const it of secondary) map.set(it.question, it.answer);
  for (const it of primary) map.set(it.question, it.answer);
  return Array.from(map.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([question, answer]) => ({ question, answer }));
}

/**
 * Carrega uma imagem (File ou dataURL/URL) em um canvas para análise de pixels.
 */
async function loadSourceToCanvas(source: File | string): Promise<HTMLCanvasElement | null> {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    if (typeof source === 'string') {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Falha ao carregar a imagem.'));
        el.src = source;
      });
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      if (canvas.width < 1 || canvas.height < 1) return null;
      ctx.drawImage(img, 0, 0);
    } else {
      const bitmap = await createImageBitmap(source);
      try {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        if (canvas.width < 1 || canvas.height < 1) return null;
        ctx.drawImage(bitmap, 0, 0);
      } finally {
        bitmap.close();
      }
    }
    return canvas;
  } catch {
    return null;
  }
}

/**
 * OCR por faixas de linhas: detecta bandas horizontais de texto via projeção de pixels
 * escuros, recorta cada banda com upscale 3x e aplica OCR em cada uma separadamente.
 *
 * Motivação: o layout analysis do Tesseract (PSM automático) tende a DESCARTAR linhas de
 * tabelas com fundo zebrado/colorido (ex: gabaritos com células alternadas lavanda/branco),
 * lendo apenas parte das questões. Isolar cada linha de texto e ampliar 3x elimina esse
 * problema e também reduz confusões de caracteres (ex: "11" lido como "1n").
 */
async function ocrByRowBands(source: File | string): Promise<string> {
  const canvas = await loadSourceToCanvas(source);
  if (!canvas) return '';
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '';
  const w = canvas.width;
  const h = canvas.height;
  if (w < 20 || h < 8) return '';

  const imageData = ctx.getImageData(0, 0, w, h);
  const px = imageData.data;

  // Projeção horizontal: quantidade de pixels escuros por linha da imagem
  const darkCount = new Int32Array(h);
  for (let y = 0; y < h; y++) {
    let count = 0;
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      const off = rowOffset + x * 4;
      const lum = 0.299 * px[off] + 0.587 * px[off + 1] + 0.114 * px[off + 2];
      if (lum < 140) count++;
    }
    darkCount[y] = count;
  }

  // Bandas de texto: linhas com pixels escuros suficientes, excluindo faixas sólidas escuras
  // (cabeçalhos/bordas com fundo azul-marinho, ex: "Língua Portuguesa", que não têm gabarito)
  const minTextDark = Math.max(6, Math.round(w * 0.01));
  const solidFraction = 0.6;
  const bands: Array<{ y0: number; y1: number }> = [];
  let start = -1;
  let last = -1;
  for (let y = 0; y < h; y++) {
    const isTextRow = darkCount[y] > minTextDark && darkCount[y] / w < solidFraction;
    if (isTextRow) {
      if (start < 0) start = y;
      last = y;
    } else if (start >= 0 && y - last > 8) {
      bands.push({ y0: start, y1: last });
      start = -1;
    }
  }
  if (start >= 0) bands.push({ y0: start, y1: last });
  if (bands.length === 0 || bands.length > 90) return '';

  const worker = await Tesseract.createWorker('por+eng');
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const texts: string[] = [];
    for (const band of bands) {
      const y0 = Math.max(0, band.y0 - 4);
      const y1 = Math.min(h, band.y1 + 5);
      const bandHeight = y1 - y0;
      if (bandHeight < 8) continue;
      const scale = 3;
      const bandCanvas = document.createElement('canvas');
      bandCanvas.width = Math.round(w * scale);
      bandCanvas.height = Math.round(bandHeight * scale);
      const bandCtx = bandCanvas.getContext('2d');
      if (!bandCtx) continue;
      bandCtx.imageSmoothingEnabled = true;
      bandCtx.drawImage(canvas, 0, y0, w, bandHeight, 0, 0, bandCanvas.width, bandCanvas.height);
      const { data: bandData } = await worker.recognize(bandCanvas);
      const bandText = (bandData.text || '').trim();
      if (bandText.length > 0) texts.push(bandText);
    }
    return texts.join('\n');
  } finally {
    await worker.terminate();
  }
}

export async function extractGabaritoFromImageLocal(
  source: File | string,
  maxQuestionNumber: number = MAX_QUESTION_NUMBER
): Promise<ExtractedItem[]> {
  // 1) Tenta primeiro o leitor estrutural de tabelas horizontais (ex: quadros de 20 colunas)
  const tableGridItems = await detectHorizontalTableGabarito(source, maxQuestionNumber);
  if (tableGridItems.length >= 5) {
    return tableGridItems;
  }

  // 2) Tenta o leitor estrutural de listas verticais em colunas (ex: "21 - B | 46 - A", com ou sem linhas zebradas)
  const verticalColumnItems = await detectVerticalColumnsGabarito(source, maxQuestionNumber);
  if (verticalColumnItems.length >= 5) {
    return verticalColumnItems;
  }

  // 3) OCR via Tesseract.js
  // 3a) OCR por faixas de linhas (robusto a linhas zebradas/fundos coloridos que o Tesseract descarta)
  let bandParsed: ExtractedItem[] = [];
  try {
    const bandText = await ocrByRowBands(source);
    if (bandText.trim().length > 0) {
      bandParsed = parseGabaritoText(bandText, maxQuestionNumber);
    }
  } catch {
    // Falha na segmentação por faixas não deve bloquear o OCR tradicional
  }

  // 3b) OCR da imagem inteira (comportamento original, mantido como rede de segurança)
  const result = await Tesseract.recognize(source, 'por+eng');
  const ocrText = result.data.text || '';
  const parsed = parseGabaritoText(ocrText, maxQuestionNumber);

  // 3c) Usa o melhor resultado OCR: união por questão (faixas prevalecem) ou o maior conjunto
  const merged = mergeExtractedItems(bandParsed, parsed);
  const ocrBest =
    merged.length >= bandParsed.length && merged.length >= parsed.length
      ? merged
      : bandParsed.length >= parsed.length
        ? bandParsed
        : parsed;
  if (ocrBest.length >= Math.max(tableGridItems.length, verticalColumnItems.length) && ocrBest.length > 0) {
    return ocrBest;
  }
  if (verticalColumnItems.length > 0) {
    return verticalColumnItems;
  }
  if (tableGridItems.length > 0) {
    return tableGridItems;
  }

  // 4) Tenta detectar círculos vermelhos em grade 10x5
  const visualItems = await detectVisualGridAnswers(source);
  if (visualItems.length > 0) {
    return visualItems;
  }

  return [];
}

const ANSWER_LETTERS: ReadonlyArray<'A' | 'B' | 'C' | 'D' | 'E'> = ['A', 'B', 'C', 'D', 'E'];
const DIGIT_CHARS: ReadonlyArray<string> = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

interface CharTemplateSet<T extends string> {
  char: T;
  patches: Float32Array[];
}

let cachedLetterTemplates: CharTemplateSet<'A' | 'B' | 'C' | 'D' | 'E'>[] | null = null;
let cachedDigitTemplates: CharTemplateSet<string>[] | null = null;

/**
 * Identifica apenas anotações coloridas (caneta vermelha, cabeçalho azul, marca-texto verde)
 * sem apagar pixels escuros de texto renderizado com ClearType (subpixel anti-aliasing).
 */
function isColoredAnnotation(r: number, g: number, b: number): boolean {
  if (r > 115 && r - g > 45 && r - b > 45) return true;
  if (b > 95 && b - r > 40) return true;
  if (g > 115 && g - r > 45 && g - b > 45) return true;
  return false;
}

interface PixelComponent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  count: number;
  sumX: number;
  sumY: number;
}

function extractConnectedComponents(
  inkGrid: Float32Array,
  gridW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  threshold: number = 0.28,
  minPixels: number = 6
): PixelComponent[] {
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  if (cw < 2 || ch < 3) return [];

  const visited = new Uint8Array(cw * ch);
  const comps: PixelComponent[] = [];

  for (let ly = 0; ly < ch; ly++) {
    for (let lx = 0; lx < cw; lx++) {
      const lIdx = ly * cw + lx;
      if (visited[lIdx]) continue;
      if (inkGrid[(y0 + ly) * gridW + (x0 + lx)] <= threshold) continue;

      const queue: number[] = [lIdx];
      visited[lIdx] = 1;
      let head = 0;
      let minX = x0 + lx;
      let maxX = x0 + lx;
      let minY = y0 + ly;
      let maxY = y0 + ly;
      let count = 0;
      let sumX = 0;
      let sumY = 0;

      while (head < queue.length) {
        const cur = queue[head++];
        const curY = Math.floor(cur / cw);
        const curX = cur - curY * cw;
        const gx = x0 + curX;
        const gy = y0 + curY;
        count++;
        sumX += gx;
        sumY += gy;
        if (gx < minX) minX = gx;
        if (gx > maxX) maxX = gx;
        if (gy < minY) minY = gy;
        if (gy > maxY) maxY = gy;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = curX + dx;
            const ny = curY + dy;
            if (nx < 0 || nx >= cw || ny < 0 || ny >= ch) continue;
            const nIdx = ny * cw + nx;
            if (!visited[nIdx] && inkGrid[(y0 + ny) * gridW + (x0 + nx)] > threshold) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      if (count >= minPixels) {
        comps.push({ minX, maxX, minY, maxY, count, sumX, sumY });
      }
    }
  }

  return comps;
}

/**
 * Encontra a caixa delimitadora (bounding box) do componente conectado principal da letra
 * mais próximo ao centro da célula, ignorando artefatos nas bordas (ex: setas ou traços externos).
 */
function findPrimaryLetterBox(
  inkGrid: Float32Array,
  gridW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  if (cw < 4 || ch < 5) return null;

  const rawComps = extractConnectedComponents(inkGrid, gridW, x0, y0, x1, y1, 0.28, 6);
  if (rawComps.length === 0) return null;

  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const scored = rawComps
    .map((c) => {
      const distNorm = Math.hypot((c.sumX / c.count - cx) / cw, (c.sumY / c.count - cy) / ch);
      return { ...c, score: c.count / (1 + distNorm * 4) };
    })
    .sort((a, b) => b.score - a.score);

  const primary = {
    minX: scored[0].minX,
    maxX: scored[0].maxX,
    minY: scored[0].minY,
    maxY: scored[0].maxY,
  };

  const mergeMargin = Math.max(2, Math.round(cw * 0.05));
  for (let i = 1; i < scored.length; i++) {
    const c = scored[i];
    const nearX = c.minX <= primary.maxX + mergeMargin && c.maxX >= primary.minX - mergeMargin;
    const nearY = c.minY <= primary.maxY + mergeMargin && c.maxY >= primary.minY - mergeMargin;
    if (nearX && nearY) {
      primary.minX = Math.min(primary.minX, c.minX);
      primary.maxX = Math.max(primary.maxX, c.maxX);
      primary.minY = Math.min(primary.minY, c.minY);
      primary.maxY = Math.max(primary.maxY, c.maxY);
    }
  }

  if (primary.maxX - primary.minX < 3 || primary.maxY - primary.minY < 4) return null;
  return primary;
}

/**
 * Reamostra uma caixa delimitadora específica para grade normalizada 16x16 (média 0, norma 1).
 */
function extractPatchFromBox(
  inkGrid: Float32Array,
  gridW: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  size: number = 16
): Float32Array | null {
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  if (bw < 2 || bh < 4) return null;

  const patch = new Float32Array(size * size);

  for (let py = 0; py < size; py++) {
    const sy = minY + (py / (size - 1)) * (bh - 1);
    const yFloor = Math.floor(sy);
    const yCeil = Math.min(maxY, yFloor + 1);
    const fy = sy - yFloor;

    for (let px = 0; px < size; px++) {
      const sx = minX + (px / (size - 1)) * (bw - 1);
      const xFloor = Math.floor(sx);
      const xCeil = Math.min(maxX, xFloor + 1);
      const fx = sx - xFloor;

      const v00 = inkGrid[yFloor * gridW + xFloor];
      const v10 = inkGrid[yFloor * gridW + xCeil];
      const v01 = inkGrid[yCeil * gridW + xFloor];
      const v11 = inkGrid[yCeil * gridW + xCeil];
      patch[py * size + px] =
        v00 * (1 - fx) * (1 - fy) +
        v10 * fx * (1 - fy) +
        v01 * (1 - fx) * fy +
        v11 * fx * fy;
    }
  }

  let sum = 0;
  for (let i = 0; i < patch.length; i++) sum += patch[i];
  const mean = sum / patch.length;
  let normSq = 0;
  for (let i = 0; i < patch.length; i++) {
    patch[i] -= mean;
    normSq += patch[i] * patch[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm < 1e-6) return null;
  for (let i = 0; i < patch.length; i++) {
    patch[i] /= norm;
  }
  return patch;
}

function extractNormalizedGlyphPatch(
  inkGrid: Float32Array,
  gridW: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number = 16,
  useConnectedComponent: boolean = true
): Float32Array | null {
  let box: { minX: number; maxX: number; minY: number; maxY: number } | null = null;

  if (useConnectedComponent) {
    box = findPrimaryLetterBox(inkGrid, gridW, x0, y0, x1, y1);
  } else {
    let minX = x1;
    let maxX = x0;
    let minY = y1;
    let maxY = y0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (inkGrid[y * gridW + x] > 0.28) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX > minX + 1 && maxY > minY + 3) {
      box = { minX, maxX, minY, maxY };
    }
  }

  if (!box) return null;
  return extractPatchFromBox(inkGrid, gridW, box.minX, box.minY, box.maxX, box.maxY, size);
}

function buildCharTemplates<T extends string>(chars: ReadonlyArray<T>): CharTemplateSet<T>[] {
  const fontSpecs = [
    'bold 46px Arial, Helvetica, sans-serif',
    '46px Arial, Helvetica, sans-serif',
    'bold 46px Calibri, "Segoe UI", Roboto, sans-serif',
    '46px Calibri, "Segoe UI", Roboto, sans-serif',
    'bold 46px Georgia, "Times New Roman", serif',
  ];

  const canvas = document.createElement('canvas');
  const size = 64;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const sets: CharTemplateSet<T>[] = [];
  for (const ch of chars) {
    const patches: Float32Array[] = [];
    for (const font of fontSpecs) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.fillStyle = '#000000';
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ch, size / 2, size / 2);

      const data = ctx.getImageData(0, 0, size, size).data;
      const ink = new Float32Array(size * size);
      for (let i = 0; i < size * size; i++) {
        const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
        ink[i] = Math.max(0, (255 - lum) / 255);
      }

      const patch = extractNormalizedGlyphPatch(ink, size, 0, 0, size - 1, size - 1, 16, false);
      if (patch) patches.push(patch);
    }
    sets.push({ char: ch, patches });
  }
  return sets;
}

function getLetterTemplates(): CharTemplateSet<'A' | 'B' | 'C' | 'D' | 'E'>[] {
  if (!cachedLetterTemplates) {
    cachedLetterTemplates = buildCharTemplates(ANSWER_LETTERS);
  }
  return cachedLetterTemplates;
}

function getDigitTemplates(): CharTemplateSet<string>[] {
  if (!cachedDigitTemplates) {
    cachedDigitTemplates = buildCharTemplates(DIGIT_CHARS);
  }
  return cachedDigitTemplates;
}

function dotProduct(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

function matchBestTemplate<T extends string>(
  patch: Float32Array,
  templates: CharTemplateSet<T>[]
): { char: T | null; score: number } {
  let bestChar: T | null = null;
  let bestScore = -Infinity;
  for (const tpl of templates) {
    for (const tp of tpl.patches) {
      const score = dotProduct(patch, tp);
      if (score > bestScore) {
        bestScore = score;
        bestChar = tpl.char;
      }
    }
  }
  return { char: bestChar, score: bestScore };
}

/**
 * Lê um número inteiro de 1 a 3 dígitos dentro de uma caixa (usando templates NCC 0-9).
 */
function readNumberInBox(
  ink: Float32Array,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  minDigitHeight: number,
  digitTpls: CharTemplateSet<string>[]
): number | null {
  const comps = extractConnectedComponents(ink, width, x0, y0, x1, y1, 0.25, 8)
    .filter((c) => c.maxY - c.minY + 1 >= minDigitHeight)
    .sort((a, b) => a.minX - b.minX);

  if (comps.length === 0 || comps.length > 3) return null;

  let numStr = '';
  for (const dc of comps) {
    const p = extractPatchFromBox(ink, width, dc.minX, dc.minY, dc.maxX, dc.maxY, 16);
    if (!p) continue;
    const m = matchBestTemplate(p, digitTpls);
    if (m.char && m.score >= 0.42) {
      numStr += m.char;
    }
  }

  if (!/^\d{1,3}$/.test(numStr)) return null;
  const val = parseInt(numStr, 10);
  return val >= 1 && val <= MAX_QUESTION_NUMBER ? val : null;
}

/**
 * Filtra divisórias verticais espúrias e interpola eventuais divisórias faltantes
 * com base na largura mediana das colunas da tabela.
 */
function normalizeVerticalGridLines(
  rawLines: Array<{ start: number; end: number }>
): Array<{ start: number; end: number }> {
  if (rawLines.length < 3) return rawLines;

  const gaps: number[] = [];
  for (let i = 0; i < rawLines.length - 1; i++) {
    gaps.push(rawLines[i + 1].start - rawLines[i].end);
  }
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)];
  if (medianGap < 12) return rawLines;

  const clean: Array<{ start: number; end: number }> = [rawLines[0]];
  for (let i = 1; i < rawLines.length; i++) {
    if (rawLines[i].start - clean[clean.length - 1].end >= medianGap * 0.45) {
      clean.push(rawLines[i]);
    }
  }

  const filled: Array<{ start: number; end: number }> = [clean[0]];
  for (let i = 0; i < clean.length - 1; i++) {
    const cur = clean[i];
    const next = clean[i + 1];
    const gap = next.start - cur.end;
    const ratio = gap / medianGap;
    if (ratio >= 1.65 && ratio <= 4.35) {
      const steps = Math.round(ratio);
      for (let s = 1; s < steps; s++) {
        const pos = Math.round(cur.end + (gap * s) / steps);
        filled.push({ start: pos, end: pos });
      }
    }
    filled.push(next);
  }
  return filled;
}

/**
 * Leitor estrutural de tabelas horizontais de gabarito (como quadros de 1..20, 21..40, 41..60):
 * - Amplia automaticamente imagens pequenas (ex: JPG comprimido) para leitura precisa.
 * - Detecta as linhas horizontais e verticais compartilhadas da grade (ignorando círculos vermelhos e faixas azuis).
 * - Identifica automaticamente o número inicial de cada faixa (ex: 1, 21, 41) via votação majoritária nos dígitos.
 * - Isola a letra no centro de cada célula preservando anti-aliasing ClearType e classifica (A, B, C, D ou E)
 *   via Correlação Cruzada Normalizada (NCC) multi-fonte.
 */
async function detectHorizontalTableGabarito(
  source: File | string,
  maxQuestionNumber: number
): Promise<ExtractedItem[]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const createdObjectUrl = typeof source === 'string' ? null : URL.createObjectURL(source);

    const finish = (items: ExtractedItem[]) => {
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
      resolve(items);
    };

    img.onload = () => {
      try {
        if (img.width < 120 || img.height < 40) {
          finish([]);
          return;
        }

        const scale = img.width < 1400 ? Math.min(3, Math.ceil(1600 / img.width)) : 1;
        const width = img.width * scale;
        const height = img.height * scale;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish([]);
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const pixels = ctx.getImageData(0, 0, width, height).data;

        const ink = new Float32Array(width * height);
        for (let i = 0; i < width * height; i++) {
          const r = pixels[i * 4];
          const g = pixels[i * 4 + 1];
          const b = pixels[i * 4 + 2];
          if (isColoredAnnotation(r, g, b)) {
            ink[i] = 0;
          } else {
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            ink[i] = Math.max(0, Math.min(1, (220 - lum) / 200));
          }
        }

        const hLineRows: number[] = [];
        for (let y = 0; y < height; y++) {
          let darkCount = 0;
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const r = pixels[i];
            const g = pixels[i + 1];
            const b = pixels[i + 2];
            if (isColoredAnnotation(r, g, b)) continue;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum < 210) darkCount++;
          }
          if (darkCount > width * 0.4) {
            hLineRows.push(y);
          }
        }

        const hLines: Array<{ start: number; end: number }> = [];
        for (const y of hLineRows) {
          if (!hLines.length || y - hLines[hLines.length - 1].end > 6) {
            hLines.push({ start: y, end: y });
          } else {
            hLines[hLines.length - 1].end = y;
          }
        }

        if (hLines.length < 3) {
          finish([]);
          return;
        }

        const findSharedVerticalLines = (
          yTop0: number,
          yTop1: number,
          yBot0: number,
          yBot1: number
        ) => {
          const hTop = yTop1 - yTop0;
          const hBot = yBot1 - yBot0;
          if (hTop < 12 || hBot < 12) return [];

          const cols: number[] = [];
          for (let x = 0; x < width; x++) {
            let cTop = 0;
            for (let y = yTop0; y <= yTop1; y++) {
              const i = (y * width + x) * 4;
              const r = pixels[i];
              const g = pixels[i + 1];
              const b = pixels[i + 2];
              if (b > r + 25) continue;
              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              if (lum < 216) cTop++;
            }
            if (cTop < hTop * 0.65) continue;

            let cBot = 0;
            for (let y = yBot0; y <= yBot1; y++) {
              const i = (y * width + x) * 4;
              const r = pixels[i];
              const g = pixels[i + 1];
              const b = pixels[i + 2];
              if (b > r + 25) continue;
              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              if (lum < 216) cBot++;
            }
            if (cBot >= hBot * 0.65) {
              cols.push(x);
            }
          }

          const vLines: Array<{ start: number; end: number }> = [];
          for (const x of cols) {
            if (!vLines.length || x - vLines[vLines.length - 1].end > 6) {
              vLines.push({ start: x, end: x });
            } else {
              vLines[vLines.length - 1].end = x;
            }
          }
          return normalizeVerticalGridLines(vLines);
        };

        const letterTemplates = getLetterTemplates();
        const digitTemplates = getDigitTemplates();
        if (letterTemplates.length === 0) {
          finish([]);
          return;
        }

        const extracted: ExtractedItem[] = [];
        let fallbackQuestion = 1;

        for (let i = 0; i < hLines.length - 2; i++) {
          const vLines = findSharedVerticalLines(
            hLines[i].end,
            hLines[i + 1].start,
            hLines[i + 1].end,
            hLines[i + 2].start
          );

          if (vLines.length >= 6) {
            const numBandStart = hLines[i].end;
            const numBandEnd = hLines[i + 1].start;
            const answerBandStart = hLines[i + 1].end;
            const answerBandEnd = hLines[i + 2].start;
            const numCols = vLines.length - 1;

            // Votação majoritária para detectar o número real da 1ª questão desta faixa (ex: 1, 21, 41...)
            const startVotes = new Map<number, number>();
            const minDigitH = Math.max(8, Math.floor((numBandEnd - numBandStart) * 0.28));
            for (let c = 0; c < numCols; c++) {
              const cellX0 = vLines[c].end;
              const cellX1 = vLines[c + 1].start;
              const nPadX = Math.max(2, Math.floor((cellX1 - cellX0) * 0.12));
              const nPadY = Math.max(2, Math.floor((numBandEnd - numBandStart) * 0.14));
              const detectedNum = readNumberInBox(
                ink,
                width,
                cellX0 + nPadX,
                numBandStart + nPadY,
                cellX1 - nPadX,
                numBandEnd - nPadY,
                minDigitH,
                digitTemplates
              );
              if (detectedNum !== null) {
                const startCandidate = detectedNum - c;
                if (startCandidate >= 1 && startCandidate <= maxQuestionNumber) {
                  startVotes.set(startCandidate, (startVotes.get(startCandidate) || 0) + 1);
                }
              }
            }

            let bandStartQ = fallbackQuestion;
            let bestVotes = 0;
            for (const [candidate, votes] of startVotes.entries()) {
              if (votes > bestVotes) {
                bestVotes = votes;
                bandStartQ = candidate;
              }
            }
            if (bestVotes < 3) {
              bandStartQ = fallbackQuestion;
            }

            for (let c = 0; c < numCols; c++) {
              const qNum = bandStartQ + c;
              if (qNum > maxQuestionNumber) break;

              const cellX0 = vLines[c].end;
              const cellX1 = vLines[c + 1].start;
              const padX = Math.max(2, Math.floor((cellX1 - cellX0) * 0.22));
              const padY = Math.max(2, Math.floor((answerBandEnd - answerBandStart) * 0.14));

              const patch = extractNormalizedGlyphPatch(
                ink,
                width,
                cellX0 + padX,
                answerBandStart + padY,
                cellX1 - padX,
                answerBandEnd - padY,
                16,
                true
              );

              if (patch) {
                const match = matchBestTemplate(patch, letterTemplates);
                if (match.char && match.score >= 0.36) {
                  extracted.push({
                    question: qNum,
                    answer: match.char,
                  });
                }
              }
            }

            fallbackQuestion = bandStartQ + numCols;
            i += 1;
          }
        }

        finish(extracted);
      } catch {
        finish([]);
      }
    };

    img.onerror = () => finish([]);
    img.src = typeof source === 'string' ? source : (createdObjectUrl as string);
  });
}

/**
 * Leitor estrutural de listas verticais de gabarito em colunas (ex: "21 - B | 46 - A" até "70 - E"),
 * com suporte a linhas zebradas (fundo alternado azul/branco) e adaptação automática da numeração real das questões.
 */
async function detectVerticalColumnsGabarito(
  source: File | string,
  maxQuestionNumber: number
): Promise<ExtractedItem[]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const createdObjectUrl = typeof source === 'string' ? null : URL.createObjectURL(source);

    const finish = (items: ExtractedItem[]) => {
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
      resolve(items);
    };

    img.onload = () => {
      try {
        if (img.width < 60 || img.height < 100) {
          finish([]);
          return;
        }

        // Amplia imagens pequenas/médias (ex: 163x662 ou 643x185) em 3x visando nitidez máxima no NCC
        const scale = img.width < 900 ? 3 : img.width < 1350 ? 2 : 1;
        const width = img.width * scale;
        const height = img.height * scale;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish([]);
          return;
        }

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const pixels = ctx.getImageData(0, 0, width, height).data;

        // 1) Calcula grade de luminância e identifica faixas horizontais de cabeçalho azul escuro (ex: "Língua Portuguesa", "Língua Inglesa")
        const lumGrid = new Uint8Array(width * height);
        const isHeaderBand = new Uint8Array(height);
        for (let y = 0; y < height; y++) {
          let blueCount = 0;
          for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            const r = pixels[i];
            const g = pixels[i + 1];
            const b = pixels[i + 2];
            lumGrid[y * width + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
            if (b > 95 && b - r > 35) {
              blueCount++;
            }
          }
          if (blueCount > width * 0.35) {
            isHeaderBand[y] = 1;
          }
        }

        // 2) Detecta e remove linhas contínuas de borda vertical (ex: divisórias verticais entre colunas da tabela)
        const isVBorder = new Uint8Array(width);
        for (let x = 0; x < width; x++) {
          let dark = 0;
          let nonHeaderH = 0;
          for (let y = 0; y < height; y++) {
            if (isHeaderBand[y]) continue;
            nonHeaderH++;
            if (lumGrid[y * width + x] < 165) dark++;
          }
          if (nonHeaderH > 0 && dark > nonHeaderH * 0.45) {
            for (let dx = -scale; dx <= scale; dx++) {
              if (x + dx >= 0 && x + dx < width) isVBorder[x + dx] = 1;
            }
          }
        }

        // 3) Detecta e remove linhas contínuas de borda horizontal e faixas de cabeçalho azul
        const isHBorder = new Uint8Array(height);
        for (let y = 0; y < height; y++) {
          if (isHeaderBand[y]) {
            isHBorder[y] = 1;
            continue;
          }
          let dark = 0;
          for (let x = 0; x < width; x++) {
            if (!isVBorder[x] && lumGrid[y * width + x] < 165) dark++;
          }
          if (dark > width * 0.35) {
            for (let dy = -scale; dy <= scale; dy++) {
              if (y + dy >= 0 && y + dy < height) isHBorder[y + dy] = 1;
            }
          }
        }

        // 4) Normalização por luminância de fundo em janela horizontal local (remove listras zebradas azuis/cinzas mesmo com margem branca lateral)
        const ink = new Float32Array(width * height);
        const winR = 22 * scale;
        const sampleStep = Math.max(1, scale * 2);
        for (let y = 0; y < height; y++) {
          if (isHBorder[y]) continue;
          for (let x = 0; x < width; x++) {
            if (isVBorder[x]) continue;
            const i = (y * width + x) * 4;
            const r = pixels[i];
            const g = pixels[i + 1];
            const b = pixels[i + 2];
            if (
              (r > 115 && r - g > 45 && r - b > 45) ||
              (g > 115 && g - r > 45 && g - b > 45) ||
              (b > 95 && b - r > 40)
            ) {
              ink[y * width + x] = 0;
              continue;
            }
            const x0 = Math.max(0, x - winR);
            const x1 = Math.min(width - 1, x + winR);
            const samples: number[] = [];
            for (let sx = x0; sx <= x1; sx += sampleStep) {
              if (!isVBorder[sx]) samples.push(lumGrid[y * width + sx]);
            }
            samples.sort((a, b) => a - b);
            const bg = samples.length
              ? Math.max(160, samples[Math.floor(samples.length * 0.75)])
              : 240;
            const lum = lumGrid[y * width + x];
            const diff = bg - lum;
            ink[y * width + x] = diff > 22 ? Math.min(1, (diff - 16) / (bg * 0.72)) : 0;
          }
        }

        const borderPad = Math.max(3, 2 * scale);
        const rowInk = new Int32Array(height);
        const colInk = new Int32Array(width);

        for (let y = borderPad; y < height - borderPad; y++) {
          for (let x = borderPad; x < width - borderPad; x++) {
            if (ink[y * width + x] > 0.3) {
              rowInk[y]++;
              colInk[x]++;
            }
          }
        }

        // Detecta faixas horizontais correspondentes às linhas de texto
        const rawRows: Array<{ start: number; end: number }> = [];
        for (let y = borderPad; y < height - borderPad; y++) {
          if (rowInk[y] >= Math.max(3, 2 * scale)) {
            if (!rawRows.length || y - rawRows[rawRows.length - 1].end > 2 * scale) {
              rawRows.push({ start: y, end: y });
            } else {
              rawRows[rawRows.length - 1].end = y;
            }
          }
        }

        const textRows = rawRows.filter((r) => r.end - r.start + 1 >= 5 * scale);
        if (textRows.length < 2) {
          finish([]);
          return;
        }

        // Detecta faixas verticais correspondentes às colunas (dígitos, hífen "-", letra)
        const rawCols: Array<{ start: number; end: number }> = [];
        const minColInk = Math.max(8, textRows.length * 2);
        for (let x = borderPad; x < width - borderPad; x++) {
          if (colInk[x] >= minColInk) {
            if (!rawCols.length || x - rawCols[rawCols.length - 1].end > 2 * scale) {
              rawCols.push({ start: x, end: x });
            } else {
              rawCols[rawCols.length - 1].end = x;
            }
          }
        }

        if (rawCols.length < 2) {
          finish([]);
          return;
        }

        // Identifica colunas de hífen ("-") pela largura estreita e espessura vertical reduzida em cada linha
        const isDashColumn = (c: { start: number; end: number }) => {
          const w = c.end - c.start + 1;
          if (w > 6 * scale) return false;
          let dashRowCount = 0;
          for (const r of textRows) {
            let minY = height;
            let maxY = 0;
            for (let y = r.start; y <= r.end; y++) {
              for (let x = c.start; x <= c.end; x++) {
                if (ink[y * width + x] > 0.3) {
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            }
            if (maxY >= minY && maxY - minY + 1 <= 4.5 * scale) {
              dashRowCount++;
            }
          }
          return dashRowCount >= Math.ceil(textRows.length * 0.5);
        };

        // Monta pares de colunas (numCol, letCol) ancorados em cada coluna de hífen "-"
        // (une automaticamente colunas de dezenas e unidades que estejam separadas antes do hífen)
        const dashIndices = rawCols
          .map((c, idx) => (isDashColumn(c) ? idx : -1))
          .filter((idx) => idx !== -1);

        const colPairs: Array<{
          numCol: { start: number; end: number };
          letCol: { start: number; end: number };
        }> = [];

        if (dashIndices.length >= 1) {
          for (let k = 0; k < dashIndices.length; k++) {
            const dIdx = dashIndices[k];
            const prevLetterIdx = k > 0 ? dashIndices[k - 1] + 1 : -1;
            const numStartIdx = prevLetterIdx + 1;
            if (numStartIdx <= dIdx - 1 && dIdx + 1 < rawCols.length) {
              colPairs.push({
                numCol: {
                  start: rawCols[numStartIdx].start,
                  end: rawCols[dIdx - 1].end,
                },
                letCol: {
                  start: rawCols[dIdx + 1].start,
                  end: rawCols[dIdx + 1].end,
                },
              });
            }
          }
        } else {
          for (let idx = 0; idx + 1 < rawCols.length; idx += 2) {
            colPairs.push({
              numCol: rawCols[idx],
              letCol: rawCols[idx + 1],
            });
          }
        }

        if (colPairs.length === 0) {
          finish([]);
          return;
        }

        const letterTemplates = getLetterTemplates();
        const digitTemplates = getDigitTemplates();
        if (letterTemplates.length === 0 || digitTemplates.length === 0) {
          finish([]);
          return;
        }

        const numRows = textRows.length;
        const numColPairs = colPairs.length;
        const minDigitH = Math.max(6, 4 * scale);

        const detectedNums: Array<Array<number | null>> = Array.from({ length: numRows }, () =>
          Array(numColPairs).fill(null)
        );
        const detectedLets: Array<Array<string | null>> = Array.from({ length: numRows }, () =>
          Array(numColPairs).fill(null)
        );

        for (let rIdx = 0; rIdx < numRows; rIdx++) {
          const r = textRows[rIdx];
          const y0 = Math.max(0, r.start - 2 * scale);
          const y1 = Math.min(height - 1, r.end + 2 * scale);

          for (let cIdx = 0; cIdx < numColPairs; cIdx++) {
            const { numCol, letCol } = colPairs[cIdx];

            detectedNums[rIdx][cIdx] = readNumberInBox(
              ink,
              width,
              Math.max(0, numCol.start - 2 * scale),
              y0,
              Math.min(width - 1, numCol.end + 2 * scale),
              y1,
              minDigitH,
              digitTemplates
            );

            const lx0 = Math.max(0, letCol.start - 2 * scale);
            const lx1 = Math.min(width - 1, letCol.end + 2 * scale);
            let minX = width;
            let maxX = 0;
            let minY = height;
            let maxY = 0;
            for (let y = y0; y <= y1; y++) {
              for (let x = lx0; x <= lx1; x++) {
                if (ink[y * width + x] > 0.25) {
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            }

            if (maxX > minX + 2 && maxY > minY + 4) {
              const patch = extractPatchFromBox(ink, width, minX, minY, maxX, maxY, 16);
              if (patch) {
                const match = matchBestTemplate(patch, letterTemplates);
                if (match.char && match.score >= 0.3) {
                  detectedLets[rIdx][cIdx] = match.char;
                }
              }
            }
          }
        }

        // Modo A: Sequência VERTICAL coluna por coluna (ex: 21..45 na col 1 e 46..70 na col 2)
        let verticalScore = 0;
        const verticalStarts: number[] = [];
        let fallbackVertStart = 1;
        for (let cIdx = 0; cIdx < numColPairs; cIdx++) {
          const votes = new Map<number, number>();
          for (let rIdx = 0; rIdx < numRows; rIdx++) {
            const dNum = detectedNums[rIdx][cIdx];
            if (dNum !== null) {
              const cand = dNum - rIdx;
              if (cand >= 1 && cand <= maxQuestionNumber) {
                votes.set(cand, (votes.get(cand) || 0) + 1);
              }
            }
          }
          let bestStart = fallbackVertStart;
          let maxV = 0;
          for (const [cand, v] of votes.entries()) {
            if (v > maxV) {
              maxV = v;
              bestStart = cand;
            }
          }
          verticalScore += maxV;
          verticalStarts.push(bestStart);
          fallbackVertStart = bestStart + numRows;
        }

        // Modo B: Sequência HORIZONTAL linha por linha (ex: 1..5 na linha 1, 6..10 na linha 2, 11..15 na linha 3, 16..20 na linha 4)
        let horizontalScore = 0;
        const horizontalStarts: number[] = [];
        let fallbackHorizStart = 1;
        for (let rIdx = 0; rIdx < numRows; rIdx++) {
          const votes = new Map<number, number>();
          for (let cIdx = 0; cIdx < numColPairs; cIdx++) {
            const dNum = detectedNums[rIdx][cIdx];
            if (dNum !== null) {
              const cand = dNum - cIdx;
              if (cand >= 1 && cand <= maxQuestionNumber) {
                votes.set(cand, (votes.get(cand) || 0) + 1);
              }
            }
          }
          let bestStart = fallbackHorizStart;
          let maxV = 0;
          for (const [cand, v] of votes.entries()) {
            if (v > maxV) {
              maxV = v;
              bestStart = cand;
            }
          }
          horizontalScore += maxV;
          horizontalStarts.push(bestStart);
          fallbackHorizStart = bestStart + numColPairs;
        }

        const extractedMap = new Map<number, string>();

        if (horizontalScore > verticalScore && horizontalScore >= 3) {
          for (let rIdx = 0; rIdx < numRows; rIdx++) {
            const rowStart = horizontalStarts[rIdx];
            for (let cIdx = 0; cIdx < numColPairs; cIdx++) {
              const qNum = rowStart + cIdx;
              const ans = detectedLets[rIdx][cIdx];
              if (ans && qNum >= 1 && qNum <= maxQuestionNumber) {
                extractedMap.set(qNum, ans);
              }
            }
          }
        } else if (verticalScore >= 2) {
          for (let cIdx = 0; cIdx < numColPairs; cIdx++) {
            const colStart = verticalStarts[cIdx];
            for (let rIdx = 0; rIdx < numRows; rIdx++) {
              const qNum = colStart + rIdx;
              const ans = detectedLets[rIdx][cIdx];
              if (ans && qNum >= 1 && qNum <= maxQuestionNumber) {
                extractedMap.set(qNum, ans);
              }
            }
          }
        }

        const results = Array.from(extractedMap.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([question, answer]) => ({ question, answer }));

        finish(results);
      } catch {
        finish([]);
      }
    };

    img.onerror = () => finish([]);
    img.src = typeof source === 'string' ? source : (createdObjectUrl as string);
  });
}

/**
 * Detecta marcações (como círculos vermelhos) em imagens de tabelas 10x5
 */
async function detectVisualGridAnswers(source: File | string): Promise<ExtractedItem[]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const createdObjectUrl = typeof source === 'string' ? null : URL.createObjectURL(source);

    const finish = (items: ExtractedItem[]) => {
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
      resolve(items);
    };

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish([]);
          return;
        }
        ctx.drawImage(img, 0, 0);

        const letters: Array<'A' | 'B' | 'C' | 'D' | 'E'> = ['A', 'B', 'C', 'D', 'E'];
        const detected: ExtractedItem[] = [];

        const gridLeft = img.width * 0.11;
        const gridRight = img.width * 0.96;
        const gridTop = img.height * 0.09;
        const gridBottom = img.height * 0.85;

        const colWidth = (gridRight - gridLeft) / 5;
        const rowHeight = (gridBottom - gridTop) / 10;

        for (let q = 1; q <= 10; q++) {
          let bestCol = -1;
          let maxRedPixels = 0;

          for (let c = 0; c < 5; c++) {
            const cellX = Math.floor(gridLeft + c * colWidth + colWidth * 0.2);
            const cellY = Math.floor(gridTop + (q - 1) * rowHeight + rowHeight * 0.15);
            const cellW = Math.max(1, Math.floor(colWidth * 0.6));
            const cellH = Math.max(1, Math.floor(rowHeight * 0.7));

            const imgData = ctx.getImageData(cellX, cellY, cellW, cellH).data;
            let redCount = 0;

            for (let i = 0; i < imgData.length; i += 4) {
              const r = imgData[i];
              const g = imgData[i + 1];
              const b = imgData[i + 2];
              if (r > 170 && g < 75 && b < 75) {
                redCount++;
              }
            }

            if (redCount > maxRedPixels && redCount > 15) {
              maxRedPixels = redCount;
              bestCol = c;
            }
          }

          if (bestCol !== -1) {
            detected.push({ question: q, answer: letters[bestCol] });
          }
        }

        finish(detected);
      } catch {
        finish([]);
      }
    };
    img.onerror = () => finish([]);
    img.src = typeof source === 'string' ? source : (createdObjectUrl as string);
  });
}
