/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  RotateCcw,
  Upload,
  FileText,
  Image as ImageIcon,
  ClipboardPaste,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Trash2,
  CheckCheck,
  XCircle,
} from 'lucide-react';
import {
  ExtractedItem,
  MAX_SUPPORTED_QUESTIONS,
  parseGabaritoText,
  extractGabaritoFromPdfLocal,
  extractGabaritoFromImageLocal,
} from './utils/localGabaritoExtractor';

type OptionLetter = 'A' | 'B' | 'C' | 'D' | 'E';
type MarkState = 0 | 1 | 2; // 0 = vazio, 1 = traço vertical | (Dúvida), 2 = cruz + (Eliminada)

const LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];
const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = MAX_SUPPORTED_QUESTIONS; // 70
const QUESTION_COUNT_OPTIONS = Array.from(
  { length: MAX_QUESTIONS - MIN_QUESTIONS + 1 },
  (_, i) => MIN_QUESTIONS + i
);

type QuestionMarks = Record<number, Record<OptionLetter, MarkState>>;
type QuestionCircled = Record<number, OptionLetter | null>;

function createEmptyQuestionMarks(): QuestionMarks {
  const initial: QuestionMarks = {};
  for (let q = 1; q <= MAX_QUESTIONS; q++) {
    initial[q] = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  }
  return initial;
}

function createEmptyQuestionCircled(): QuestionCircled {
  const initial: QuestionCircled = {};
  for (let q = 1; q <= MAX_QUESTIONS; q++) {
    initial[q] = null;
  }
  return initial;
}

/**
 * Distribui `totalQuestions` (de 5 a 70) equilibradamente em 5 colunas
 */
function buildQuestionColumns(totalQuestions: number): number[][] {
  const numCols = 5;
  const basePerCol = Math.floor(totalQuestions / numCols);
  const remainder = totalQuestions % numCols;

  const columns: number[][] = [];
  let currentQ = 1;

  for (let col = 0; col < numCols; col++) {
    const countInThisCol = basePerCol + (col < remainder ? 1 : 0);
    const colItems: number[] = [];
    for (let i = 0; i < countInThisCol; i++) {
      colItems.push(currentQ++);
    }
    columns.push(colItems);
  }

  return columns;
}

interface QuestionOptionItemProps {
  markState: MarkState;
  isCircled: boolean;
  isOfficialAnswer?: boolean;
  showCorrection?: boolean;
  letter: OptionLetter;
  contextLabel: string;
  onLeftSideClick: () => void;
  onLetterClick: () => void;
}

/**
 * Componente de alternativa de cada questão:
 * - Clicar AO LADO ESQUERDO da letra (`onLeftSideClick`):
 *   Insere o traço vertical (|) no 1º clique, completa a cruz (+) no 2º clique e limpa no 3º clique.
 *   Quando clicar ao lado de uma letra para inserir o traço, o círculo da questão sai e ficam apenas os traços.
 * - Clicar EXATAMENTE NA LETRA (`onLetterClick`):
 *   Cria/alterna o CÍRCULO VERMELHO na letra, permanecendo o círculo e o traço que já existirem.
 * - O CÍRCULO VERMELHO também é criado automaticamente quando o gabarito é carregado.
 */
const QuestionOptionItem: React.FC<QuestionOptionItemProps> = ({
  markState,
  isCircled,
  isOfficialAnswer = false,
  showCorrection = false,
  letter,
  contextLabel,
  onLeftSideClick,
  onLetterClick,
}) => {
  return (
    <div className="relative flex items-center select-none group py-0.5">
      {/* Botão AO LADO ESQUERDO da letra: EXCLUSIVO para inserir Traço Vertical (|) e Cruz (+) */}
      <button
        type="button"
        onClick={onLeftSideClick}
        aria-label={`${contextLabel} lado esquerdo da letra ${letter}: ${
          markState === 0
            ? 'sem traço, clique ao lado da letra para inserir traço vertical'
            : markState === 1
            ? 'traço vertical inserido, clique ao lado da letra para completar cruz'
            : 'cruz completa, clique ao lado da letra para limpar'
        }`}
        title={
          markState === 0
            ? 'Clique ao lado da letra: inserir traço vertical ( | )'
            : markState === 1
            ? 'Clique ao lado da letra: completar cruz ( + )'
            : 'Clique ao lado da letra: limpar traço/cruz'
        }
        className={`relative z-10 flex items-center justify-center w-9 h-7 -ml-1 mr-0.5 rounded transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#43337a] ${
          markState === 0
            ? 'hover:bg-[#43337a]/10 active:bg-[#43337a]/15'
            : markState === 1
            ? 'bg-[#43337a]/8 hover:bg-[#43337a]/15'
            : 'bg-[#7c2d5e]/10 hover:bg-[#7c2d5e]/18'
        }`}
      >
        {/* Guia visual sutil de onde clicar ao lado da letra quando está vazio */}
        {markState === 0 && (
          <span
            aria-hidden="true"
            className="w-4 h-4 rounded-xs border border-dashed border-[#43337a]/30 group-hover:border-[#43337a]/70 flex items-center justify-center transition-opacity"
          >
            <span className="w-0.5 h-2.5 bg-[#43337a]/25 group-hover:bg-[#43337a]/60 rounded-full transition-colors" />
          </span>
        )}

        {/* SVG do Traço Vertical (1º clique) e Cruz Completa (2º clique) */}
        {markState > 0 && (
          <svg
            viewBox="0 0 24 24"
            className="w-5 h-5 overflow-visible"
            aria-hidden="true"
          >
            {/* Traço Vertical (sempre presente nos estados 1 e 2) */}
            <line
              x1="12"
              y1="2"
              x2="12"
              y2="22"
              stroke={markState === 2 ? '#7c2d5e' : '#231942'}
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            {/* Traço Horizontal para completar a CRUZ no 2º clique (estado 2) */}
            {markState === 2 && (
              <line
                x1="2"
                y1="12"
                x2="24"
                y2="12"
                stroke="#7c2d5e"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            )}
          </svg>
        )}
      </button>

      {/* Botão EXATAMENTE NA LETRA: EXCLUSIVO para criar/remover o CÍRCULO VERMELHO (mantendo o traço) */}
      <button
        type="button"
        onClick={onLetterClick}
        aria-label={`${contextLabel} letra ${letter}: ${
          isCircled
            ? 'circulada em vermelho, clique na letra para remover o círculo'
            : 'clique na letra para criar o círculo vermelho'
        }`}
        title={
          isCircled
            ? 'Clique na letra: remover círculo vermelho'
            : 'Clique na letra: criar círculo vermelho (mantendo os traços)'
        }
        className={`relative z-10 px-1 py-0.5 font-bold text-[19px] leading-none tracking-tight cursor-pointer rounded transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
          isCircled
            ? 'text-red-700 font-extrabold'
            : markState === 2
            ? 'text-[#7c2d5e]/75 hover:text-red-600'
            : 'text-[#231942] hover:text-red-600'
        }`}
      >
        {letter})
      </button>

      {/* CÍRCULO DE VERMELHO envolvendo a letra e permanecendo junto com o traço */}
      {isCircled && (
        <svg
          viewBox="0 0 68 34"
          className="pointer-events-none absolute left-[13px] top-1/2 -translate-y-1/2 w-[54px] h-[31px] z-20 overflow-visible"
          aria-hidden="true"
        >
          <ellipse
            cx="33"
            cy="17"
            rx="26"
            ry="13.5"
            fill="rgba(220, 38, 38, 0.08)"
            stroke="#dc2626"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </svg>
      )}

      {/* Indicador discreto na alternativa correta quando a correção com o gabarito anexado está ativa */}
      {showCorrection && isOfficialAnswer && (
        <span
          className="ml-2 text-[11px] font-mono-num font-extrabold text-emerald-700"
          title="Alternativa correta segundo o gabarito anexado"
        >
          ✓ Gabarito
        </span>
      )}
    </div>
  );
};

export default function App() {
  const [totalQuestions, setTotalQuestions] = useState<number>(10);
  const [questionMarks, setQuestionMarks] = useState<QuestionMarks>(createEmptyQuestionMarks);
  const [circledByQuestion, setCircledByQuestion] = useState<QuestionCircled>(createEmptyQuestionCircled);
  // Armazena o gabarito extraído do arquivo anexado (PDF / Imagem / Texto) para o botão "Corrigir com o Gabarito Anexado"
  const [attachedGabaritoKey, setAttachedGabaritoKey] = useState<QuestionCircled>(createEmptyQuestionCircled);
  const [isCorrectionActive, setIsCorrectionActive] = useState<boolean>(false);

  // Estados da área de colar/importar Gabarito (PDF ou Imagem)
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [extractionSuccess, setExtractionSuccess] = useState<string | null>(null);
  const [attachedPreviewUrl, setAttachedPreviewUrl] = useState<string | null>(null);
  const [attachedFileName, setAttachedFileName] = useState<string | null>(null);
  const [attachedMimeType, setAttachedMimeType] = useState<string | null>(null);
  const [pastedTextInput, setPastedTextInput] = useState<string>('');
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Colunas dinâmicas conforme a quantidade de questões escolhida (de 5 até 20)
  const questionColumns = useMemo(() => buildQuestionColumns(totalQuestions), [totalQuestions]);

  // Verifica se há pelo menos 1 questão no gabarito anexado dentro do limite de questões ativo
  const hasAttachedGabarito = useMemo(() => {
    for (let q = 1; q <= totalQuestions; q++) {
      if (attachedGabaritoKey[q] !== null) return true;
    }
    return false;
  }, [attachedGabaritoKey, totalQuestions]);

  /**
   * 1) Clicar AO LADO DA LETRA:
   * - Insere o traço vertical (|) no 1º clique, vira cruz (+) no 2º clique, limpa no 3º clique.
   * - Quando clicar ao lado de uma letra para inserir o traço, o círculo daquela questão SAI e permanecem os traços.
   */
  const handleLeftSideClick = (questionNum: number, letter: OptionLetter) => {
    setQuestionMarks((prev) => {
      const currentState = prev[questionNum][letter];
      const nextState: MarkState = ((currentState + 1) % 3) as MarkState;

      const updatedQuestion = {
        ...prev[questionNum],
        [letter]: nextState,
      };

      // Se clicou ao lado de uma letra para inserir o traço (nextState === 1),
      // o círculo deve sair e ficar apenas os traços:
      if (nextState === 1) {
        setCircledByQuestion((cPrev) => ({
          ...cPrev,
          [questionNum]: null,
        }));
      } else {
        // Se transformou em cruz (nextState === 2) ou limpou (nextState === 0):
        // Verifica se restou apenas 1 letra com traço vertical (|) após eliminar com cruz (+)
        const withVerticalStroke = LETTERS.filter((l) => updatedQuestion[l] === 1);
        const withCross = LETTERS.filter((l) => updatedQuestion[l] === 2);

        if (withVerticalStroke.length === 1 && withCross.length >= 1) {
          setCircledByQuestion((cPrev) => ({
            ...cPrev,
            [questionNum]: withVerticalStroke[0],
          }));
        } else if (nextState === 2) {
          setCircledByQuestion((cPrev) => ({
            ...cPrev,
            [questionNum]: cPrev[questionNum] === letter ? null : cPrev[questionNum],
          }));
        }
      }

      return {
        ...prev,
        [questionNum]: updatedQuestion,
      };
    });
  };

  /**
   * 2) Clicar EXATAMENTE NA LETRA:
   * - Cria (ou remove) o CÍRCULO VERMELHO na letra clicada.
   * - Permanece o círculo e o traço (não apaga nenhum traço nem altera os traços existentes).
   */
  const handleLetterClick = (questionNum: number, letter: OptionLetter) => {
    setCircledByQuestion((prev) => ({
      ...prev,
      [questionNum]: prev[questionNum] === letter ? null : letter,
    }));
  };

  /**
   * 3) Salva o gabarito extraído do arquivo/texto anexado (até 70 questões) e cria os círculos vermelhos conforme o gabarito
   */
  const applyExtractedGabaritoToQuestions = useCallback(
    (items: ExtractedItem[], activeLimit: number) => {
      let maxQuestionFound = 0;
      for (const item of items) {
        const qNum = Number(item.question);
        const cleanAnswer = (item.answer || '').trim().toUpperCase() as OptionLetter;
        if (qNum >= 1 && qNum <= MAX_QUESTIONS && LETTERS.includes(cleanAnswer)) {
          if (qNum > maxQuestionFound) {
            maxQuestionFound = qNum;
          }
        }
      }

      const effectiveLimit =
        maxQuestionFound > activeLimit
          ? Math.min(MAX_QUESTIONS, Math.max(MIN_QUESTIONS, maxQuestionFound))
          : activeLimit;

      if (effectiveLimit !== activeLimit) {
        setTotalQuestions(effectiveLimit);
      }

      let appliedCount = 0;
      const validByQuestion: Record<number, OptionLetter> = {};
      for (const item of items) {
        const qNum = Number(item.question);
        if (qNum < 1 || qNum > MAX_QUESTIONS) continue;
        const cleanAnswer = (item.answer || '').trim().toUpperCase() as OptionLetter;
        if (LETTERS.includes(cleanAnswer)) {
          validByQuestion[qNum] = cleanAnswer;
          if (qNum <= effectiveLimit) {
            appliedCount++;
          }
        }
      }

      setAttachedGabaritoKey(() => {
        const nextKey: QuestionCircled = createEmptyQuestionCircled();
        for (const [qStr, ans] of Object.entries(validByQuestion)) {
          nextKey[Number(qStr)] = ans;
        }
        return nextKey;
      });

      setCircledByQuestion((prev) => {
        const next: QuestionCircled = { ...prev };
        for (const [qStr, ans] of Object.entries(validByQuestion)) {
          next[Number(qStr)] = ans;
        }
        return next;
      });

      return { appliedCount, effectiveLimit };
    },
    []
  );

  /**
   * 4) Botão "CORRIGIR COM O GABARITO ANEXADO":
   * - NÃO recoloca nem altera os círculos ou traços nas questões.
   * - Apenas COMPARA as respostas informadas pelo usuário nas questões (letra circulada ou letra única com traço)
   *   com o gabarito anexado, exibindo o comparativo de acertos e erros.
   */
  const handleCorrectWithAttachedGabarito = () => {
    if (!hasAttachedGabarito) {
      setExtractionError('Anexe ou cole primeiro um arquivo/texto de gabarito para corrigir.');
      return;
    }

    setIsCorrectionActive(true);
    setExtractionError(null);
  };

  // Processa um arquivo (PDF ou Imagem) colado via Ctrl+V, arrastado ou selecionado
  const processGabaritoFile = useCallback(
    async (file: File) => {
      setExtractionError(null);
      setExtractionSuccess(null);
      setIsCorrectionActive(false);

      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const isImage = file.type.startsWith('image/');

      if (!isPdf && !isImage) {
        setExtractionError('Formato inválido. Cole ou envie um arquivo PDF ou uma Imagem (PNG, JPG, WEBP).');
        return;
      }

      const mimeType = isPdf ? 'application/pdf' : file.type || 'image/png';
      setAttachedFileName(file.name || (isPdf ? 'gabarito.pdf' : 'gabarito-colado.png'));
      setAttachedMimeType(mimeType);

      // Cria preview local do arquivo colado
      const objectUrl = URL.createObjectURL(file);
      setAttachedPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return objectUrl;
      });

      setIsExtracting(true);

      try {
        let items: ExtractedItem[] = [];

        // 1) Extração local direta no navegador (lê até 70 questões do PDF/Imagem)
        try {
          if (isPdf) {
            items = await extractGabaritoFromPdfLocal(file, MAX_QUESTIONS);
          } else {
            items = await extractGabaritoFromImageLocal(file, MAX_QUESTIONS);
          }
        } catch (localErr) {
          console.warn('Aviso na leitura local:', localErr);
        }

        // 2) Se a leitura local não encontrou itens suficientes, tenta a rota de servidor como complemento
        if (items.length === 0) {
          try {
            const base64Data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => {
                const result = reader.result as string;
                const base64 = result.includes(',') ? result.split(',')[1] : result;
                resolve(base64);
              };
              reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
              reader.readAsDataURL(file);
            });

            const response = await fetch('/api/extract-gabarito', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                mimeType,
                base64Data,
              }),
            });

            if (response.ok) {
              const data = await response.json();
              if (Array.isArray(data.items)) {
                items = data.items;
              }
            }
          } catch {
            // Ignora falha de rede/créditos da API para não bloquear o usuário
          }
        }

        if (items.length === 0) {
          setExtractionError(
            `Arquivo anexado acima. Não foi possível detectar automaticamente os pares 1–${totalQuestions} na imagem/PDF — você pode clicar diretamente nas letras das questões ou colar o texto do gabarito abaixo.`
          );
          return;
        }

        const { appliedCount, effectiveLimit } = applyExtractedGabaritoToQuestions(
          items,
          totalQuestions
        );
        const formattedSummary = items
          .filter((it) => it.question >= 1 && it.question <= effectiveLimit && it.answer)
          .sort((a, b) => a.question - b.question)
          .map((it) => `Q${String(it.question).padStart(2, '0')}: ${it.answer.toUpperCase()}`)
          .join(' · ');

        setExtractionSuccess(
          `Gabarito carregado (${appliedCount} questões aplicadas de Q01 a Q${String(effectiveLimit).padStart(2, '0')}): ${formattedSummary}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Erro ao processar o arquivo do gabarito.';
        setExtractionError(msg);
      } finally {
        setIsExtracting(false);
      }
    },
    [applyExtractedGabaritoToQuestions, totalQuestions]
  );

  // Processa texto colado do gabarito instantaneamente no navegador (criando somente os círculos)
  const processPastedText = useCallback(
    (rawText: string) => {
      if (!rawText.trim()) return;
      setExtractionError(null);
      setExtractionSuccess(null);
      setIsCorrectionActive(false);

      const parsedItems = parseGabaritoText(rawText, MAX_QUESTIONS);
      if (parsedItems.length > 0) {
        const { appliedCount, effectiveLimit } = applyExtractedGabaritoToQuestions(
          parsedItems,
          totalQuestions
        );
        const formattedSummary = parsedItems
          .filter((it) => it.question >= 1 && it.question <= effectiveLimit)
          .sort((a, b) => a.question - b.question)
          .map((it) => `Q${String(it.question).padStart(2, '0')}: ${it.answer.toUpperCase()}`)
          .join(' · ');
        setExtractionSuccess(
          `Gabarito aplicado (${appliedCount} questões identificadas): ${formattedSummary}`
        );
      } else {
        setExtractionError(
          'Formato não reconhecido. Digite ou cole no formato "1-E 2-B 3-B..." ou apenas as letras "E B B A C...".'
        );
      }
    },
    [applyExtractedGabaritoToQuestions, totalQuestions]
  );

  // Listener global de Ctrl+V (paste) para permitir colar print/imagem ou PDF diretamente na página
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const clipboardItems = e.clipboardData?.items;
      if (!clipboardItems) return;

      for (let i = 0; i < clipboardItems.length; i++) {
        const item = clipboardItems[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file && (file.type.startsWith('image/') || file.type === 'application/pdf')) {
            e.preventDefault();
            processGabaritoFile(file);
            return;
          }
        }
      }

      // Se não for imagem/PDF e o foco não estiver na caixa de texto, verifica se colou texto de gabarito
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag !== 'textarea' && activeTag !== 'input') {
        const pastedText = e.clipboardData?.getData('text/plain');
        if (pastedText && pastedText.trim().length > 0) {
          setPastedTextInput(pastedText);
          processPastedText(pastedText);
        }
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [processGabaritoFile, processPastedText]);

  // Reinicia as marcações das questões (mantendo o arquivo de gabarito anexado caso queira corrigir novamente)
  const handleResetAll = () => {
    setQuestionMarks(createEmptyQuestionMarks());
    setCircledByQuestion(createEmptyQuestionCircled());
    setIsCorrectionActive(false);
    setExtractionError(null);
    setExtractionSuccess(null);
  };

  const handleClearAttachment = () => {
    if (attachedPreviewUrl) {
      URL.revokeObjectURL(attachedPreviewUrl);
    }
    setAttachedPreviewUrl(null);
    setAttachedFileName(null);
    setAttachedMimeType(null);
    setAttachedGabaritoKey(createEmptyQuestionCircled());
    setIsCorrectionActive(false);
    setExtractionError(null);
    setExtractionSuccess(null);
    setPastedTextInput('');
  };

  // Estatísticas, contagem de letras circuladas e COMPARAÇÃO entre a resposta informada pelo usuário e o gabarito anexado (para as questões de 1 até totalQuestions)
  const stats = useMemo(() => {
    let verticalStrokes = 0;
    let crosses = 0;
    let totalCircled = 0;
    const circledCounts: Record<OptionLetter, number> = { A: 0, B: 0, C: 0, D: 0, E: 0 };

    let hits = 0;
    let totalWithGabarito = 0;
    const questionCorrectionStatus: Record<
      number,
      {
        official: OptionLetter | null;
        informed: OptionLetter | null;
        isHit: boolean;
      }
    > = {};

    for (let q = 1; q <= totalQuestions; q++) {
      for (const l of LETTERS) {
        const st = questionMarks[q][l];
        if (st === 1) verticalStrokes++;
        if (st === 2) crosses++;
      }

      const circledLetter = circledByQuestion[q];
      if (circledLetter) {
        circledCounts[circledLetter]++;
        totalCircled++;
      }

      // Resposta informada pelo usuário na questão:
      // 1º: a letra que está circulada atualmente na questão;
      // 2º: se não houver letra circulada, verifica se o usuário deixou apenas 1 letra com traço vertical (|)
      const strokesInQuestion = LETTERS.filter((l) => questionMarks[q][l] === 1);
      const informedLetter: OptionLetter | null =
        circledLetter ?? (strokesInQuestion.length === 1 ? strokesInQuestion[0] : null);

      const official = attachedGabaritoKey[q];
      if (official) {
        totalWithGabarito++;
        const isHit = informedLetter !== null && informedLetter === official;
        if (isHit) hits++;

        questionCorrectionStatus[q] = {
          official,
          informed: informedLetter,
          isHit,
        };
      } else {
        questionCorrectionStatus[q] = {
          official: null,
          informed: informedLetter,
          isHit: false,
        };
      }
    }

    return {
      verticalStrokes,
      crosses,
      totalCircled,
      circledCounts,
      hits,
      totalWithGabarito,
      questionCorrectionStatus,
    };
  }, [questionMarks, circledByQuestion, attachedGabaritoKey, totalQuestions]);

  return (
    <div className="min-h-screen flex flex-col bg-[#f3f1fa] text-[#1e1738]">
      {/* Top Bar limpa com seletor de quantidade de questões (5 até 20) */}
      <header className="flex flex-wrap items-center justify-between gap-4 px-6 py-3.5 bg-white/90 border-b border-[#dad5ec] backdrop-blur-xs">
        <a
          href="#folha-treino"
          className="text-lg font-extrabold tracking-tight text-[#231942] whitespace-nowrap shrink-0 flex items-center gap-2.5"
        >
          <span>Técnica do Gabarito</span>
          <span className="font-handwriting text-2xl font-bold text-[#7c2d5e] tracking-normal">
            - Prof. João Batista
          </span>
          <img
            src="/assets/aistudio/Generated_Image_November_30__2026_-_5_04PM_306a5bd0.jpg"
            alt="Prof. João Batista"
            referrerPolicy="no-referrer"
            className="w-11 h-11 rounded-full object-cover object-top border-2 border-[#7c2d5e] shadow-2xs shrink-0"
          />
        </a>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Seletor de quantidade de questões (de 5 até 20) */}
          <div className="flex items-center gap-2 bg-[#f3f1fa] border border-[#cfc8e8] rounded-lg px-3 py-1.5">
            <label
              htmlFor="question-count-select"
              className="text-xs font-bold text-[#231942] whitespace-nowrap"
            >
              Quantidade de Questões:
            </label>
            <select
              id="question-count-select"
              value={totalQuestions}
              onChange={(e) => {
                const newCount = Number(e.target.value);
                setTotalQuestions(newCount);
              }}
              className="text-xs font-extrabold font-mono-num text-[#7c2d5e] bg-white border border-[#b8aedc] rounded px-2 py-1 cursor-pointer focus:outline-2 focus:outline-[#43337a]"
            >
              {QUESTION_COUNT_OPTIONS.map((num) => (
                <option key={num} value={num}>
                  {String(num).padStart(2, '0')} questões
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleResetAll}
            className="px-4 py-2 text-xs font-bold text-white bg-[#231942] rounded-lg hover:bg-[#362863] transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Limpar Questões
          </button>
        </div>
      </header>

      {/* Folha Principal */}
      <main id="folha-treino" className="flex-1 px-4 sm:px-8 py-6">
        <div className="max-w-[1600px] mx-auto bg-[#f6f5fc] rounded-xl border border-[#d6d0ea] shadow-xs relative overflow-hidden p-6 sm:p-10">
          {/* Detalhe superior direito fiel à imagem (listras inclinadas no topo direito) */}
          <div
            aria-hidden="true"
            className="hidden sm:flex items-center gap-3 absolute top-0 right-10 h-6 overflow-hidden opacity-85"
          >
            {Array.from({ length: 8 }).map((_, idx) => (
              <span
                key={idx}
                className="w-2.5 h-10 bg-[#231942] -rotate-25 transform origin-center"
              />
            ))}
          </div>

          {/* Estrutura dividida: Lado Esquerdo (5 Colunas com 5 a 70 questões) | Linha Divisória Vertical | Lado Direito (Contador A..E + Linha Horizontal + Área de Colar Gabarito e Botão Corrigir) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-0 items-stretch pt-2">
            {/* LADO ESQUERDO: 5 Colunas de Questões (Q 01 até Q totalQuestions) */}
            <div className="lg:col-span-7 lg:pr-6">
              <div className="grid grid-cols-5 gap-2 sm:gap-5">
                {questionColumns.map((colQuestions, colIdx) => (
                  <div key={colIdx} className="flex flex-col gap-7">
                    {colQuestions.map((qNum) => {
                      const formattedQ = String(qNum).padStart(2, '0');
                      const circledLetter = circledByQuestion[qNum];
                      const correctionInfo = stats.questionCorrectionStatus[qNum];

                      return (
                        <div key={qNum} className="flex flex-col">
                          {/* Título da Questão: Q 01. na cor vinho/roxa conforme imagem */}
                          <div className="flex items-center gap-1.5 mb-1 pl-7">
                            <span className="text-[18px] font-extrabold tracking-tight text-[#7c2d5e] font-mono-num whitespace-nowrap">
                              Q {formattedQ}.
                            </span>
                            {isCorrectionActive && correctionInfo?.official && (
                              <span
                                className={`inline-flex items-center gap-0.5 text-xs font-mono-num font-bold ${
                                  correctionInfo.isHit ? 'text-emerald-700' : 'text-red-700'
                                }`}
                                title={
                                  correctionInfo.isHit
                                    ? `Acerto! Gabarito: ${correctionInfo.official}`
                                    : `Gabarito oficial: ${correctionInfo.official}`
                                }
                              >
                                {correctionInfo.isHit ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>{correctionInfo.official}</span>
                                  </>
                                ) : (
                                  <>
                                    <XCircle className="w-3.5 h-3.5" />
                                    <span>Gab: {correctionInfo.official}</span>
                                  </>
                                )}
                              </span>
                            )}
                          </div>

                          {/* Lista vertical de alternativas A) B) C) D) E) */}
                          <div className="flex flex-col">
                            {LETTERS.map((letter) => (
                              <QuestionOptionItem
                                key={letter}
                                letter={letter}
                                markState={questionMarks[qNum][letter]}
                                isCircled={circledLetter === letter}
                                isOfficialAnswer={attachedGabaritoKey[qNum] === letter}
                                showCorrection={isCorrectionActive}
                                contextLabel={`Questão ${formattedQ}`}
                                onLeftSideClick={() => handleLeftSideClick(qNum, letter)}
                                onLetterClick={() => handleLetterClick(qNum, letter)}
                              />
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            {/* LADO DIREITO: Divisória vertical roxa + Contador A) B) C) D) E) + Divisória horizontal + Área de Colar/Importar Gabarito e Botão Corrigir */}
            <div className="lg:col-span-5 lg:border-l-2 lg:border-[#534682] flex flex-col justify-start">
              {/* Bloco Superior Direito: Lista vertical A) B) C) D) E) SEM critério de cliques, servindo para contar quantas letras foram circuladas */}
              <div className="px-6 sm:px-10 pt-1 pb-5">
                <div className="flex items-start justify-between gap-4">
                  {/* Lista A) B) C) D) E) limpa exibindo a contagem de letras circuladas em vermelho */}
                  <div className="flex flex-col gap-1.5 select-none">
                    {LETTERS.map((letter) => {
                      const count = stats.circledCounts[letter];
                      return (
                        <div key={letter} className="flex items-center gap-4 h-7">
                          <span className="font-bold text-xl tracking-tight text-[#231942] w-7">
                            {letter})
                          </span>

                          {/* Exibe a quantidade de vezes que esta letra foi circulada em vermelho */}
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono-num text-lg font-extrabold transition-colors ${
                                count > 0 ? 'text-red-600' : 'text-[#231942]/35'
                              }`}
                            >
                              {count}
                            </span>

                            {/* Representação visual das letras circuladas */}
                            {count > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 ml-1" aria-hidden="true">
                                {Array.from({ length: count }).map((_, i) => (
                                  <span
                                    key={i}
                                    className="inline-block w-3.5 h-3.5 rounded-full border-2 border-red-600 bg-red-600/10"
                                    title={`${count} círculo(s) na letra ${letter}`}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Legenda informativa do contador */}
                  <div className="flex flex-col items-end gap-2 text-right">
                    <span className="text-xs font-bold text-[#534682]">
                      Contador de Letras Circuladas (A–E)
                    </span>
                    <p className="text-xs text-[#645982] max-w-[240px]">
                      Conta automaticamente quantas letras estão circuladas em vermelho nas questões Q 01 a Q {String(totalQuestions).padStart(2, '0')}.
                    </p>
                  </div>
                </div>
              </div>

              {/* Linha divisória horizontal conforme a imagem */}
              <div className="border-t-2 border-[#534682] w-full" />

              {/* NO LOCAL DA TABELA: Botão de Corrigir com o Gabarito Anexado + Área para COLAR ou ENVIAR o Gabarito em PDF ou Imagem */}
              <div className="px-6 sm:px-10 pt-6 pb-4 flex-1 flex flex-col gap-3.5">
                {/* Cabeçalho + BOTÃO DE DESTAQUE: CORRIGIR COM O GABARITO ANEXADO */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-xl border border-[#cfc8e8] shadow-2xs">
                  <div className="space-y-0.5">
                    <h2 className="text-sm font-extrabold text-[#231942]">
                      Correção pelo Gabarito Anexado
                    </h2>
                    <p className="text-xs text-[#544973]">
                      {hasAttachedGabarito
                        ? 'Gabarito carregado! Clique no botão ao lado para comparar as questões informadas com o gabarito anexado.'
                        : 'Anexe ou cole um PDF/Imagem do gabarito abaixo para habilitar a correção.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleCorrectWithAttachedGabarito}
                      disabled={!hasAttachedGabarito || isExtracting}
                      className="px-4 py-2.5 text-xs font-extrabold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer inline-flex items-center gap-2 shadow-2xs whitespace-nowrap"
                    >
                      <CheckCheck className="w-4 h-4" />
                      Corrigir com o Gabarito Anexado
                    </button>

                    {isCorrectionActive && (
                      <button
                        type="button"
                        onClick={() => setIsCorrectionActive(false)}
                        className="px-3 py-2.5 text-xs font-semibold rounded-lg border border-[#c5bddf] bg-[#f6f5fc] text-[#231942] hover:bg-[#eae6f7] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Ocultar Correção
                      </button>
                    )}
                  </div>
                </div>

                {/* Painel de Resultado da Correção quando o usuário clica em "Corrigir com o Gabarito Anexado" */}
                {isCorrectionActive && hasAttachedGabarito && (
                  <div className="bg-white rounded-xl border border-[#cfc8e8] p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eae6f7] pb-2.5">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                        <span className="text-sm font-extrabold text-[#231942]">
                          Resultado da Comparação com o Gabarito Anexado
                        </span>
                      </div>
                      <span className="text-xs font-mono-num font-extrabold text-emerald-800">
                        Total de Acertos: {stats.hits} de {stats.totalWithGabarito} questões
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {Array.from({ length: totalQuestions }, (_, i) => i + 1).map((qNum) => {
                        const info = stats.questionCorrectionStatus[qNum];
                        const formattedQ = String(qNum).padStart(2, '0');
                        if (!info?.official) return null;

                        return (
                          <div
                            key={qNum}
                            className={`flex flex-col items-center justify-center p-2 rounded-lg border text-xs font-mono-num ${
                              info.isHit
                                ? 'bg-emerald-50/80 border-emerald-300 text-emerald-950'
                                : 'bg-red-50/80 border-red-300 text-red-950'
                            }`}
                          >
                            <div className="font-extrabold">
                              Q{formattedQ}: {info.isHit ? '✓ Acertou' : '✗ Errou'}
                            </div>
                            <div className="text-[11px] font-sans font-semibold mt-0.5">
                              Marcado: <strong>{info.informed ?? '—'}</strong> · Gab: <strong>{info.official}</strong>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Input oculto para seleção de PDF ou Imagem */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      processGabaritoFile(file);
                    }
                    e.target.value = '';
                  }}
                />

                {/* Zona de Colagem (Ctrl+V) e Drag & Drop de PDF / Imagem */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingOver(true);
                  }}
                  onDragLeave={() => setIsDraggingOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) {
                      processGabaritoFile(file);
                    }
                  }}
                  onClick={() => {
                    if (!isExtracting) {
                      fileInputRef.current?.click();
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`relative flex flex-col items-center justify-center text-center rounded-xl border-2 border-dashed p-5 transition-all cursor-pointer min-h-[170px] ${
                    isDraggingOver
                      ? 'border-[#7c2d5e] bg-[#7c2d5e]/10'
                      : 'border-[#7b6fa8] bg-white/85 hover:bg-white hover:border-[#231942]'
                  }`}
                >
                  {isExtracting ? (
                    <div className="flex flex-col items-center gap-3 py-4">
                      <Loader2 className="w-8 h-8 text-[#7c2d5e] animate-spin" />
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-[#231942]">
                          Lendo gabarito e criando os círculos vermelhos...
                        </p>
                        <p className="text-xs text-[#544973]">
                          Identificando as alternativas corretas de Q 01 a Q {String(totalQuestions).padStart(2, '0')}
                        </p>
                      </div>
                    </div>
                  ) : attachedPreviewUrl ? (
                    <div
                      className="w-full flex flex-col items-center gap-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="w-full flex items-center justify-between gap-2 pb-2 border-b border-[#e2ddf0]">
                        <div className="flex items-center gap-2 text-xs font-bold text-[#231942] truncate">
                          {attachedMimeType === 'application/pdf' ? (
                            <FileText className="w-4 h-4 text-[#7c2d5e] shrink-0" />
                          ) : (
                            <ImageIcon className="w-4 h-4 text-[#7c2d5e] shrink-0" />
                          )}
                          <span className="truncate">{attachedFileName}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleCorrectWithAttachedGabarito}
                            className="px-2.5 py-1 text-xs font-bold rounded bg-red-600 text-white hover:bg-red-700 cursor-pointer inline-flex items-center gap-1"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            Corrigir Agora
                          </button>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="px-2.5 py-1 text-xs font-semibold rounded bg-[#eae6f7] text-[#231942] hover:bg-[#dad3f0] cursor-pointer"
                          >
                            Trocar Arquivo
                          </button>
                          <button
                            type="button"
                            onClick={handleClearAttachment}
                            className="p-1 text-xs text-red-700 hover:bg-red-50 rounded cursor-pointer"
                            title="Remover gabarito anexado"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {attachedMimeType === 'application/pdf' ? (
                        <object
                          data={attachedPreviewUrl}
                          type="application/pdf"
                          className="w-full h-44 rounded border border-[#d6d0ea] bg-[#f8f7fc]"
                        >
                          <p className="text-xs text-[#544973] p-4">
                            PDF carregado ({attachedFileName}).
                          </p>
                        </object>
                      ) : (
                        <div className="max-h-48 overflow-auto rounded border border-[#d6d0ea] bg-[#f8f7fc] p-1">
                          <img
                            src={attachedPreviewUrl}
                            alt="Gabarito colado"
                            className="max-h-44 w-auto mx-auto object-contain rounded"
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-2.5 max-w-md">
                      <div className="flex items-center gap-2 text-[#43337a]">
                        <ClipboardPaste className="w-6 h-6" />
                        <Upload className="w-5 h-5" />
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-[#231942]">
                          Pressione <span className="underline">Ctrl + V</span> para colar a Imagem do Gabarito
                        </p>
                        <p className="text-xs text-[#544973]">
                          ou clique aqui / arraste um arquivo <strong>PDF</strong> ou <strong>Imagem (PNG, JPG)</strong> com o gabarito das questões 1 a {totalQuestions}.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Campo rápido para colar gabarito em texto (ex: 1-E 2-B 3-B... ou apenas E B B A C...) */}
                <div className="bg-white/90 rounded-xl border border-[#d6d0ea] p-3 space-y-2">
                  <label
                    htmlFor="paste-text-gabarito"
                    className="block text-xs font-bold text-[#231942]"
                  >
                    Ou cole/digite as respostas do Gabarito (cria somente o círculo vermelho):
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="paste-text-gabarito"
                      type="text"
                      value={pastedTextInput}
                      onChange={(e) => setPastedTextInput(e.target.value)}
                      onPaste={(e) => {
                        const text = e.clipboardData.getData('text/plain');
                        if (text && text.trim()) {
                          e.preventDefault();
                          setPastedTextInput(text);
                          processPastedText(text);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && pastedTextInput.trim()) {
                          e.preventDefault();
                          processPastedText(pastedTextInput);
                        }
                      }}
                      placeholder="Ex: 1-E 2-B 3-B 4-A 5-C 6-C 7-D 8-E 9-B 10-A..."
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-[#c5bddf] bg-white text-[#1e1738] focus:outline-2 focus:outline-[#43337a]"
                    />
                    <button
                      type="button"
                      disabled={isExtracting || !pastedTextInput.trim()}
                      onClick={() => processPastedText(pastedTextInput)}
                      className="px-4 py-1.5 text-xs font-bold rounded-lg bg-[#7c2d5e] text-white hover:bg-[#63224a] disabled:opacity-45 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Circular Gabarito
                    </button>
                  </div>
                </div>

                {/* Mensagens de retorno do preenchimento automático */}
                {extractionSuccess && (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                    <div className="font-medium leading-relaxed">{extractionSuccess}</div>
                  </div>
                )}

                {extractionError && (
                  <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-xs">
                    <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="font-medium leading-relaxed">{extractionError}</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
