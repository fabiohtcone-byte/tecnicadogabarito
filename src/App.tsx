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
  MAX_QUESTION_NUMBER,
  parseGabaritoText,
  extractGabaritoFromPdfLocal,
  extractGabaritoFromImageLocal,
} from './utils/localGabaritoExtractor';

type OptionLetter = 'A' | 'B' | 'C' | 'D' | 'E';
type MarkState = 0 | 1 | 2; // 0 = vazio, 1 = traço vertical | (Dúvida), 2 = cruz + (Eliminada)

const LETTERS: OptionLetter[] = ['A', 'B', 'C', 'D', 'E'];
const EMPTY_OPTION_MARKS: Record<OptionLetter, MarkState> = { A: 0, B: 0, C: 0, D: 0, E: 0 };
const MIN_QUESTIONS = 1;
const MAX_QUESTIONS = MAX_SUPPORTED_QUESTIONS; // 70
const QUESTION_COUNT_OPTIONS = Array.from(
  { length: MAX_QUESTIONS - MIN_QUESTIONS + 1 },
  (_, i) => MIN_QUESTIONS + i
);

const QUESTION_RANGE_PRESETS: Array<{ label: string; start: number; end: number }> = [
  { label: 'Q 01 a Q 10 (10)', start: 1, end: 10 },
  { label: 'Q 01 a Q 20 (20)', start: 1, end: 20 },
  { label: 'Q 01 a Q 30 (30)', start: 1, end: 30 },
  { label: 'Q 01 a Q 40 (40)', start: 1, end: 40 },
  { label: 'Q 01 a Q 50 (50)', start: 1, end: 50 },
  { label: 'Q 01 a Q 60 (60)', start: 1, end: 60 },
  { label: 'Q 01 a Q 70 (70)', start: 1, end: 70 },
  { label: 'Q 11 a Q 20 (10)', start: 11, end: 20 },
  { label: 'Q 21 a Q 40 (20)', start: 21, end: 40 },
  { label: 'Q 21 a Q 45 (25)', start: 21, end: 45 },
  { label: 'Q 21 a Q 60 (40)', start: 21, end: 60 },
  { label: 'Q 21 a Q 70 (50)', start: 21, end: 70 },
  { label: 'Q 31 a Q 60 (30)', start: 31, end: 60 },
  { label: 'Q 31 a Q 70 (40)', start: 31, end: 70 },
  { label: 'Q 41 a Q 60 (20)', start: 41, end: 60 },
  { label: 'Q 46 a Q 70 (25)', start: 46, end: 70 },
  { label: 'Q 51 a Q 70 (20)', start: 51, end: 70 },
];

type QuestionMarks = Record<number, Record<OptionLetter, MarkState>>;
type QuestionCircled = Record<number, OptionLetter | null>;

function createEmptyQuestionMarks(): QuestionMarks {
  const initial: QuestionMarks = {};
  for (let q = 1; q <= MAX_QUESTION_NUMBER; q++) {
    initial[q] = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  }
  return initial;
}

function createEmptyQuestionCircled(): QuestionCircled {
  const initial: QuestionCircled = {};
  for (let q = 1; q <= MAX_QUESTION_NUMBER; q++) {
    initial[q] = null;
  }
  return initial;
}

// Gabarito pré-carregado (Língua Portuguesa Q1–10 e Língua Inglesa Q11–20)
const PRELOADED_GABARITO: Record<number, OptionLetter> = {
  1: 'E', 2: 'B', 3: 'B', 4: 'A', 5: 'C',
  6: 'C', 7: 'D', 8: 'E', 9: 'B', 10: 'A',
  11: 'E', 12: 'D', 13: 'E', 14: 'A', 15: 'D',
  16: 'E', 17: 'C', 18: 'C', 19: 'B', 20: 'C',
};

function createPreloadedQuestionCircled(): QuestionCircled {
  const initial = createEmptyQuestionCircled();
  for (const [qStr, ans] of Object.entries(PRELOADED_GABARITO)) {
    initial[Number(qStr)] = ans;
  }
  return initial;
}

/**
 * Distribui a lista de números de questões em 5 colunas seguindo a sequência na horizontal
 * (da esquerda para a direita em cada linha: Q1, Q2, Q3, Q4, Q5 na 1ª linha; Q6..Q10 na 2ª linha, etc.)
 */
function buildQuestionColumns(questionNumbers: number[]): number[][] {
  const numCols = 5;
  const columns: number[][] = Array.from({ length: numCols }, () => []);

  questionNumbers.forEach((qNum, idx) => {
    columns[idx % numCols].push(qNum);
  });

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
    <div className="relative flex items-center select-none group py-px">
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
        className={`relative z-10 flex items-center justify-center w-7 h-[22px] -ml-1 mr-0.5 rounded transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#43337a] ${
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
            className="w-3.5 h-3.5 rounded-xs border border-dashed border-[#43337a]/30 group-hover:border-[#43337a]/70 flex items-center justify-center transition-opacity"
          >
            <span className="w-0.5 h-2 bg-[#43337a]/25 group-hover:bg-[#43337a]/60 rounded-full transition-colors" />
          </span>
        )}

        {/* SVG do Traço Vertical (1º clique) e Cruz Completa (2º clique) */}
        {markState > 0 && (
          <svg
            viewBox="0 0 24 24"
            className="w-4 h-4 overflow-visible"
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
        className={`relative z-10 px-1 py-0.5 font-bold text-[15px] leading-none tracking-tight cursor-pointer rounded transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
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
          className="pointer-events-none absolute left-[10px] top-1/2 -translate-y-1/2 w-[43px] h-[25px] z-20 overflow-visible"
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
          className="ml-1.5 text-[10px] font-mono-num font-extrabold text-emerald-700"
          title="Alternativa correta segundo o gabarito anexado"
        >
          ✓ Gabarito
        </span>
      )}
    </div>
  );
};

export default function App() {
  const [startQuestion, setStartQuestion] = useState<number>(1);
  const [totalQuestions, setTotalQuestions] = useState<number>(20);
  const [questionMarks, setQuestionMarks] = useState<QuestionMarks>(createEmptyQuestionMarks);
  const [circledByQuestion, setCircledByQuestion] = useState<QuestionCircled>(createPreloadedQuestionCircled);
  // Armazena o gabarito extraído do arquivo anexado (PDF / Imagem / Texto) para o botão "Corrigir com o Gabarito Anexado"
  const [attachedGabaritoKey, setAttachedGabaritoKey] = useState<QuestionCircled>(createPreloadedQuestionCircled);
  const [isCorrectionActive, setIsCorrectionActive] = useState<boolean>(false);
  // Marcações locais independentes nas letras A) a E) do contador superior direito
  const [counterLetterMarks, setCounterLetterMarks] = useState<Record<OptionLetter, boolean>>({
    A: false,
    B: false,
    C: false,
    D: false,
    E: false,
  });

  // Estados da área de colar/importar Gabarito (PDF ou Imagem)
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [extractionSuccess, setExtractionSuccess] = useState<string | null>(null);
  const [attachedPreviewUrl, setAttachedPreviewUrl] = useState<string | null>('/gabarito-preload.png');
  const [attachedFileName, setAttachedFileName] = useState<string | null>('gabarito_portugues_ingles.png');
  const [attachedMimeType, setAttachedMimeType] = useState<string | null>('image/png');
  const [pastedTextInput, setPastedTextInput] = useState<string>('');
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const extractionRunIdRef = useRef<number>(0);

  // Lista dinâmica dos números reais das questões exibidas (adaptada ao gabarito anexado, ex: Q 21 a Q 70)
  const activeQuestionNumbers = useMemo(
    () => Array.from({ length: totalQuestions }, (_, i) => startQuestion + i),
    [startQuestion, totalQuestions]
  );

  const firstActiveQuestion = activeQuestionNumbers[0] ?? 1;
  const lastActiveQuestion =
    activeQuestionNumbers[activeQuestionNumbers.length - 1] ?? totalQuestions;
  const formattedFirstQ = String(firstActiveQuestion).padStart(2, '0');
  const formattedLastQ = String(lastActiveQuestion).padStart(2, '0');

  // Campos editáveis para o usuário informar diretamente o intervalo (De Q ... até Q ...)
  const [startQuestionInput, setStartQuestionInput] = useState<string>(String(firstActiveQuestion));
  const [endQuestionInput, setEndQuestionInput] = useState<string>(String(lastActiveQuestion));
  const editingFieldRef = useRef<'start' | 'end' | null>(null);

  useEffect(() => {
    if (editingFieldRef.current !== 'start') {
      setStartQuestionInput(String(firstActiveQuestion));
    }
    if (editingFieldRef.current !== 'end') {
      setEndQuestionInput(String(lastActiveQuestion));
    }
  }, [firstActiveQuestion, lastActiveQuestion]);

  const applyRangeBounds = useCallback(
    (rawStart: number, rawEnd: number) => {
      const clampedStart = Math.min(MAX_QUESTION_NUMBER, Math.max(1, Math.round(rawStart)));
      const minValidEnd = clampedStart;
      const maxValidEnd = Math.min(
        MAX_QUESTION_NUMBER,
        clampedStart + MAX_QUESTIONS - 1
      );
      const clampedEnd = Math.min(maxValidEnd, Math.max(minValidEnd, Math.round(rawEnd)));
      const newCount = Math.min(
        MAX_QUESTIONS,
        Math.max(MIN_QUESTIONS, clampedEnd - clampedStart + 1)
      );

      setStartQuestion(clampedStart);
      setTotalQuestions(newCount);
      setStartQuestionInput(String(clampedStart));
      setEndQuestionInput(String(clampedStart + newCount - 1));
    },
    []
  );

  const handleStartInputChange = (val: string) => {
    setStartQuestionInput(val);
    const parsedStart = parseInt(val, 10);
    const parsedEnd = parseInt(endQuestionInput, 10);
    if (
      !Number.isNaN(parsedStart) &&
      parsedStart >= 1 &&
      parsedStart <= MAX_QUESTION_NUMBER &&
      !Number.isNaN(parsedEnd) &&
      parsedEnd >= parsedStart &&
      parsedEnd - parsedStart + 1 <= MAX_QUESTIONS
    ) {
      setStartQuestion(parsedStart);
      setTotalQuestions(parsedEnd - parsedStart + 1);
    }
  };

  const handleEndInputChange = (val: string) => {
    setEndQuestionInput(val);
    const parsedStart = parseInt(startQuestionInput, 10);
    const parsedEnd = parseInt(val, 10);
    if (
      !Number.isNaN(parsedStart) &&
      !Number.isNaN(parsedEnd) &&
      parsedEnd >= parsedStart &&
      parsedEnd <= MAX_QUESTION_NUMBER &&
      parsedEnd - parsedStart + 1 <= MAX_QUESTIONS
    ) {
      setStartQuestion(parsedStart);
      setTotalQuestions(parsedEnd - parsedStart + 1);
    }
  };

  const commitStartInput = () => {
    editingFieldRef.current = null;
    const parsedStart = parseInt(startQuestionInput, 10);
    if (Number.isNaN(parsedStart)) {
      setStartQuestionInput(String(firstActiveQuestion));
      return;
    }
    const clampedStart = Math.min(MAX_QUESTION_NUMBER, Math.max(1, parsedStart));
    const parsedEnd = parseInt(endQuestionInput, 10);
    const targetEnd =
      Number.isNaN(parsedEnd) || parsedEnd < clampedStart
        ? Math.min(MAX_QUESTION_NUMBER, clampedStart + totalQuestions - 1)
        : parsedEnd;
    applyRangeBounds(clampedStart, targetEnd);
  };

  const commitEndInput = () => {
    editingFieldRef.current = null;
    const parsedEnd = parseInt(endQuestionInput, 10);
    if (Number.isNaN(parsedEnd)) {
      setEndQuestionInput(String(lastActiveQuestion));
      return;
    }
    const parsedStart = parseInt(startQuestionInput, 10);
    const baseStart = Number.isNaN(parsedStart) ? firstActiveQuestion : parsedStart;
    if (parsedEnd < baseStart) {
      const clampedEnd = Math.min(MAX_QUESTION_NUMBER, Math.max(1, parsedEnd));
      const newStart = Math.max(1, clampedEnd - totalQuestions + 1);
      applyRangeBounds(newStart, clampedEnd);
    } else {
      applyRangeBounds(baseStart, parsedEnd);
    }
  };

  const currentPresetValue = useMemo(() => {
    const match = QUESTION_RANGE_PRESETS.find(
      (p) => p.start === firstActiveQuestion && p.end === lastActiveQuestion
    );
    return match ? `${match.start}-${match.end}` : 'custom';
  }, [firstActiveQuestion, lastActiveQuestion]);

  // Colunas dinâmicas conforme as questões ativas (distribuídas em 5 colunas)
  const questionColumns = useMemo(
    () => buildQuestionColumns(activeQuestionNumbers),
    [activeQuestionNumbers]
  );

  // Verifica se há pelo menos 1 questão no gabarito anexado dentro da faixa ativa de questões
  const hasAttachedGabarito = useMemo(() => {
    for (const q of activeQuestionNumbers) {
      if ((attachedGabaritoKey[q] ?? null) !== null) return true;
    }
    return false;
  }, [attachedGabaritoKey, activeQuestionNumbers]);

  /**
   * 1) Clicar AO LADO DA LETRA:
   * - Insere o traço vertical (|) no 1º clique, vira cruz (+) no 2º clique, limpa no 3º clique.
   * - Quando clicar ao lado de uma letra para inserir o traço, o círculo daquela questão SAI e permanecem os traços.
   */
  const handleLeftSideClick = (questionNum: number, letter: OptionLetter) => {
    setQuestionMarks((prev) => {
      const currentMarks = prev[questionNum] ?? EMPTY_OPTION_MARKS;
      const currentState = currentMarks[letter];
      const nextState: MarkState = ((currentState + 1) % 3) as MarkState;

      const updatedQuestion = {
        ...currentMarks,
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
   * 3) Salva o gabarito extraído do arquivo/texto anexado, adapta automaticamente a numeração
   *    (ex: Q 21 a Q 70) e a quantidade de questões, e cria os círculos vermelhos conforme o gabarito.
   */
  const applyExtractedGabaritoToQuestions = useCallback(
    (items: ExtractedItem[], activeLimit: number, currentStart: number) => {
      let minQuestionFound = Infinity;
      let maxQuestionFound = 0;
      const validByQuestion: Record<number, OptionLetter> = {};

      for (const item of items) {
        const qNum = Number(item.question);
        const cleanAnswer = (item.answer || '').trim().toUpperCase() as OptionLetter;
        if (qNum >= 1 && qNum <= MAX_QUESTION_NUMBER && LETTERS.includes(cleanAnswer)) {
          validByQuestion[qNum] = cleanAnswer;
          if (qNum < minQuestionFound) minQuestionFound = qNum;
          if (qNum > maxQuestionFound) maxQuestionFound = qNum;
        }
      }

      if (maxQuestionFound === 0 || !Number.isFinite(minQuestionFound)) {
        return {
          appliedCount: 0,
          firstQuestion: currentStart,
          lastQuestion: currentStart + activeLimit - 1,
        };
      }

      const span = maxQuestionFound - minQuestionFound + 1;
      const clampedSpan = Math.min(MAX_QUESTIONS, Math.max(MIN_QUESTIONS, span));
      const nextStart = minQuestionFound;

      // Adapta a quantidade de questões quando o gabarito inicia em número diferente de 1,
      // muda a faixa inicial, ou ultrapassa a quantidade atual exibida
      const shouldAdaptCount =
        nextStart !== 1 || currentStart !== 1 || span > activeLimit;
      const effectiveCount = shouldAdaptCount ? clampedSpan : activeLimit;
      const lastQuestion = nextStart + effectiveCount - 1;

      setStartQuestion(nextStart);
      if (effectiveCount !== activeLimit) {
        setTotalQuestions(effectiveCount);
      }

      let appliedCount = 0;
      for (const qStr of Object.keys(validByQuestion)) {
        const qNum = Number(qStr);
        if (qNum >= nextStart && qNum <= lastQuestion) {
          appliedCount++;
        }
      }

      setAttachedGabaritoKey(() => {
        const nextKey: QuestionCircled = createEmptyQuestionCircled();
        for (const [qStr, ans] of Object.entries(validByQuestion)) {
          nextKey[Number(qStr)] = ans;
        }
        return nextKey;
      });

      setCircledByQuestion(() => {
        const next: QuestionCircled = createEmptyQuestionCircled();
        for (const [qStr, ans] of Object.entries(validByQuestion)) {
          next[Number(qStr)] = ans;
        }
        return next;
      });

      return { appliedCount, firstQuestion: nextStart, lastQuestion };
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
      const currentRunId = ++extractionRunIdRef.current;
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

        // 1) Extração local direta no navegador (preserva a numeração real do gabarito até Q200)
        try {
          if (isPdf) {
            items = await extractGabaritoFromPdfLocal(file, MAX_QUESTION_NUMBER);
          } else {
            items = await extractGabaritoFromImageLocal(file, MAX_QUESTION_NUMBER);
          }
        } catch (localErr) {
          console.warn('Aviso na leitura local:', localErr);
        }

        if (currentRunId !== extractionRunIdRef.current) return;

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

            if (currentRunId !== extractionRunIdRef.current) return;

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

        if (currentRunId !== extractionRunIdRef.current) return;

        if (items.length === 0) {
          setExtractionError(
            `Arquivo anexado acima. Não foi possível detectar automaticamente o gabarito na imagem/PDF — você pode clicar diretamente nas letras das questões ou colar o texto do gabarito abaixo.`
          );
          return;
        }

        const { appliedCount, firstQuestion, lastQuestion } =
          applyExtractedGabaritoToQuestions(items, totalQuestions, startQuestion);
        const formattedSummary = items
          .filter(
            (it) =>
              it.question >= firstQuestion && it.question <= lastQuestion && it.answer
          )
          .sort((a, b) => a.question - b.question)
          .map((it) => `Q${String(it.question).padStart(2, '0')}: ${it.answer.toUpperCase()}`)
          .join(' · ');

        setExtractionSuccess(
          `Gabarito carregado (${appliedCount} questões aplicadas de Q${String(firstQuestion).padStart(2, '0')} a Q${String(lastQuestion).padStart(2, '0')}): ${formattedSummary}`
        );
      } catch (err: unknown) {
        if (currentRunId !== extractionRunIdRef.current) return;
        const msg = err instanceof Error ? err.message : 'Erro ao processar o arquivo do gabarito.';
        setExtractionError(msg);
      } finally {
        if (currentRunId === extractionRunIdRef.current) {
          setIsExtracting(false);
        }
      }
    },
    [applyExtractedGabaritoToQuestions, totalQuestions, startQuestion]
  );

  // Processa texto colado do gabarito instantaneamente no navegador (criando somente os círculos)
  const processPastedText = useCallback(
    (rawText: string) => {
      if (!rawText.trim()) return;
      setExtractionError(null);
      setExtractionSuccess(null);
      setIsCorrectionActive(false);

      const parsedItems = parseGabaritoText(rawText, MAX_QUESTION_NUMBER);
      if (parsedItems.length > 0) {
        const { appliedCount, firstQuestion, lastQuestion } =
          applyExtractedGabaritoToQuestions(parsedItems, totalQuestions, startQuestion);
        const formattedSummary = parsedItems
          .filter((it) => it.question >= firstQuestion && it.question <= lastQuestion)
          .sort((a, b) => a.question - b.question)
          .map((it) => `Q${String(it.question).padStart(2, '0')}: ${it.answer.toUpperCase()}`)
          .join(' · ');
        setExtractionSuccess(
          `Gabarito aplicado (${appliedCount} questões de Q${String(firstQuestion).padStart(2, '0')} a Q${String(lastQuestion).padStart(2, '0')}): ${formattedSummary}`
        );
      } else {
        setExtractionError(
          'Formato não reconhecido. Digite ou cole no formato "21-B 22-A 23-D..." ou "1-E 2-B 3-B..." ou apenas as letras "E B B A C...".'
        );
      }
    },
    [applyExtractedGabaritoToQuestions, totalQuestions, startQuestion]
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

  const handleToggleCounterLetter = (letter: OptionLetter) => {
    setCounterLetterMarks((prev) => ({
      ...prev,
      [letter]: !prev[letter],
    }));
  };

  // Reinicia TUDO: marcações das questões, correção, texto colado e o GABARITO ANEXADO
  // (assim o card "Referência", que é calculado a partir do gabarito, também é limpo)
  const handleResetAll = () => {
    extractionRunIdRef.current++;
    setIsExtracting(false);
    if (attachedPreviewUrl) {
      URL.revokeObjectURL(attachedPreviewUrl);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setQuestionMarks(createEmptyQuestionMarks());
    setCircledByQuestion(createEmptyQuestionCircled());
    setAttachedGabaritoKey(createEmptyQuestionCircled());
    setAttachedPreviewUrl(null);
    setAttachedFileName(null);
    setAttachedMimeType(null);
    setPastedTextInput('');
    setCounterLetterMarks({ A: false, B: false, C: false, D: false, E: false });
    setIsCorrectionActive(false);
    setExtractionError(null);
    setExtractionSuccess(null);
  };

  const handleClearAttachment = () => {
    extractionRunIdRef.current++;
    setIsExtracting(false);
    if (attachedPreviewUrl) {
      URL.revokeObjectURL(attachedPreviewUrl);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setAttachedPreviewUrl(null);
    setAttachedFileName(null);
    setAttachedMimeType(null);
    setAttachedGabaritoKey(createEmptyQuestionCircled());
    setCircledByQuestion(createEmptyQuestionCircled());
    setIsCorrectionActive(false);
    setExtractionError(null);
    setExtractionSuccess(null);
    setPastedTextInput('');
  };

  // Estatísticas, contagem de letras circuladas e COMPARAÇÃO entre a resposta informada pelo usuário e o gabarito anexado (para as questões ativas)
  const stats = useMemo(() => {
    let verticalStrokes = 0;
    let crosses = 0;
    let totalCircled = 0;
    let totalCircledOnly = 0;
    const circledCounts: Record<OptionLetter, number> = { A: 0, B: 0, C: 0, D: 0, E: 0 };
    const circledOnlyCounts: Record<OptionLetter, number> = { A: 0, B: 0, C: 0, D: 0, E: 0 };

    let hits = 0;
    let totalWithGabarito = 0;
    const gabaritoLetterCounts: Record<OptionLetter, number> = { A: 0, B: 0, C: 0, D: 0, E: 0 };
    const questionCorrectionStatus: Record<
      number,
      {
        official: OptionLetter | null;
        informed: OptionLetter | null;
        isHit: boolean;
      }
    > = {};

    for (const q of activeQuestionNumbers) {
      const qMarks = questionMarks[q] ?? EMPTY_OPTION_MARKS;
      for (const l of LETTERS) {
        const st = qMarks[l];
        if (st === 1) verticalStrokes++;
        if (st === 2) crosses++;
      }

      const circledLetter = circledByQuestion[q] ?? null;
      if (circledLetter) {
        circledCounts[circledLetter]++;
        totalCircled++;
        // Letra marcada SOMENTE com o círculo (sem traço vertical | e sem cruz +)
        if (qMarks[circledLetter] === 0) {
          circledOnlyCounts[circledLetter]++;
          totalCircledOnly++;
        }
      }

      // Resposta informada pelo usuário na questão:
      // 1º: a letra que está circulada atualmente na questão;
      // 2º: se não houver letra circulada, verifica se o usuário deixou apenas 1 letra com traço vertical (|)
      const strokesInQuestion = LETTERS.filter((l) => qMarks[l] === 1);
      const informedLetter: OptionLetter | null =
        circledLetter ?? (strokesInQuestion.length === 1 ? strokesInQuestion[0] : null);

      const official = attachedGabaritoKey[q] ?? null;
      if (official) {
        totalWithGabarito++;
        gabaritoLetterCounts[official]++;
        const isHit = informedLetter !== null && informedLetter === official;
        if (isHit) hits++;

        questionCorrectionStatus[q] = {
          official,
          informed: informedLetter,
          isHit,
        };
      } else {
        if (circledLetter) {
          gabaritoLetterCounts[circledLetter]++;
        }
        questionCorrectionStatus[q] = {
          official: null,
          informed: informedLetter,
          isHit: false,
        };
      }
    }

    // Se o intervalo atual não tiver gabarito preenchido, verifica todas as letras presentes no gabarito anexado completo
    let totalGabaritoCount = LETTERS.reduce((acc, l) => acc + gabaritoLetterCounts[l], 0);
    if (totalGabaritoCount === 0) {
      for (let q = 1; q <= MAX_QUESTION_NUMBER; q++) {
        const official = attachedGabaritoKey[q] ?? null;
        if (official) {
          gabaritoLetterCounts[official]++;
          totalGabaritoCount++;
        }
      }
    }

    // Quantidade de letras distintas (ex: 4 para A-D ou 5 para A-E) pertencentes ao gabarito
    // Quando NÃO há gabarito anexado (limpo), não inventa letras: tudo fica zerado e o card "Referência" é ocultado
    const presentGabaritoLetters = LETTERS.filter((l) => gabaritoLetterCounts[l] > 0);
    const hasAnyGabaritoLetter = totalGabaritoCount > 0;
    const distinctGabaritoLetters = hasAnyGabaritoLetter
      ? presentGabaritoLetters.length >= 2
        ? presentGabaritoLetters.length
        : LETTERS.length
      : 0;

    const totalQuestionsInInterval = activeQuestionNumbers.length || 1;
    const referenceQuestionsPerLetter = hasAnyGabaritoLetter
      ? Math.floor(totalQuestionsInInterval / distinctGabaritoLetters)
      : 0;
    const referenceLettersOverQuestions =
      distinctGabaritoLetters > 0 ? distinctGabaritoLetters / totalQuestionsInInterval : 0;

    return {
      verticalStrokes,
      crosses,
      totalCircled,
      totalCircledOnly,
      circledCounts,
      circledOnlyCounts,
      gabaritoLetterCounts,
      totalGabaritoCount,
      distinctGabaritoLetters,
      presentGabaritoLetters: hasAnyGabaritoLetter
        ? presentGabaritoLetters.length >= 2
          ? presentGabaritoLetters
          : LETTERS
        : [],
      referenceQuestionsPerLetter,
      referenceLettersOverQuestions,
      hits,
      totalWithGabarito,
      questionCorrectionStatus,
    };
  }, [questionMarks, circledByQuestion, attachedGabaritoKey, activeQuestionNumbers]);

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

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Seletor e campos para informar o Intervalo de Questões (De Q ... até Q ...) */}
          <div className="flex flex-wrap items-center gap-2 bg-[#f3f1fa] border border-[#cfc8e8] rounded-lg px-3 py-1.5">
            <label
              htmlFor="question-range-preset"
              className="text-xs font-bold text-[#231942] whitespace-nowrap"
            >
              Intervalo:
            </label>
            <select
              id="question-range-preset"
              aria-label="Selecionar intervalo de questões"
              value={currentPresetValue}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'custom') return;
                const [sStr, eStr] = val.split('-');
                const s = Number(sStr);
                const end = Number(eStr);
                if (s >= 1 && end >= s) {
                  applyRangeBounds(s, end);
                }
              }}
              className="text-xs font-extrabold font-mono-num text-[#43337a] bg-white border border-[#b8aedc] rounded px-2 py-1 cursor-pointer focus:outline-2 focus:outline-[#43337a]"
            >
              <option value="custom">
                Personalizado (Q {formattedFirstQ}–Q {formattedLastQ})
              </option>
              {QUESTION_RANGE_PRESETS.map((preset) => (
                <option key={`${preset.start}-${preset.end}`} value={`${preset.start}-${preset.end}`}>
                  {preset.label}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 pl-1 border-l border-[#cfc8e8]">
              <label
                htmlFor="start-question-input"
                className="text-xs font-bold text-[#231942] whitespace-nowrap"
              >
                De Q
              </label>
              <input
                id="start-question-input"
                type="number"
                min={1}
                max={MAX_QUESTION_NUMBER}
                value={startQuestionInput}
                onFocus={() => {
                  editingFieldRef.current = 'start';
                }}
                onChange={(e) => handleStartInputChange(e.target.value)}
                onBlur={commitStartInput}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className="w-14 text-center text-xs font-extrabold font-mono-num text-[#7c2d5e] bg-white border border-[#b8aedc] rounded px-1.5 py-1 focus:outline-2 focus:outline-[#43337a]"
              />
              <label
                htmlFor="end-question-input"
                className="text-xs font-bold text-[#231942] whitespace-nowrap"
              >
                até Q
              </label>
              <input
                id="end-question-input"
                type="number"
                min={1}
                max={MAX_QUESTION_NUMBER}
                value={endQuestionInput}
                onFocus={() => {
                  editingFieldRef.current = 'end';
                }}
                onChange={(e) => handleEndInputChange(e.target.value)}
                onBlur={commitEndInput}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className="w-14 text-center text-xs font-extrabold font-mono-num text-[#7c2d5e] bg-white border border-[#b8aedc] rounded px-1.5 py-1 focus:outline-2 focus:outline-[#43337a]"
              />
            </div>
          </div>

          {/* Seletor rápido de quantidade total de questões a partir da questão inicial */}
          <div className="flex items-center gap-2 bg-[#f3f1fa] border border-[#cfc8e8] rounded-lg px-3 py-1.5">
            <label
              htmlFor="question-count-select"
              className="text-xs font-bold text-[#231942] whitespace-nowrap"
            >
              Qtd:
            </label>
            <select
              id="question-count-select"
              value={totalQuestions}
              onChange={(e) => {
                const newCount = Number(e.target.value);
                applyRangeBounds(startQuestion, startQuestion + newCount - 1);
              }}
              className="text-xs font-extrabold font-mono-num text-[#7c2d5e] bg-white border border-[#b8aedc] rounded px-2 py-1 cursor-pointer focus:outline-2 focus:outline-[#43337a]"
            >
              {QUESTION_COUNT_OPTIONS.map((num) => (
                <option key={num} value={num}>
                  {String(num).padStart(2, '0')} {num === 1 ? 'questão' : 'questões'}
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
              <div className="grid grid-cols-5 gap-2 sm:gap-4">
                {questionColumns.map((colQuestions, colIdx) => (
                  <div key={colIdx} className="flex flex-col gap-5">
                    {colQuestions.map((qNum) => {
                      const formattedQ = String(qNum).padStart(2, '0');
                      const qMarks = questionMarks[qNum] ?? EMPTY_OPTION_MARKS;
                      const circledLetter = circledByQuestion[qNum] ?? null;
                      const correctionInfo = stats.questionCorrectionStatus[qNum];

                      return (
                        <div key={qNum} className="flex flex-col">
                          {/* Título da Questão: Q 01. (ou número adaptado do gabarito) na cor vinho/roxa */}
                          <div className="flex items-center gap-1.5 mb-0.5 pl-5.5">
                            <span className="text-[14.5px] font-extrabold tracking-tight text-[#7c2d5e] font-mono-num whitespace-nowrap">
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
                                markState={qMarks[letter]}
                                isCircled={circledLetter === letter}
                                isOfficialAnswer={(attachedGabaritoKey[qNum] ?? null) === letter}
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
              {/* Bloco Superior Direito: Lista vertical A) B) C) D) E) com contador automático e marcação local clicável nas letras */}
              <div className="px-6 sm:px-10 pt-1 pb-5 space-y-4">
                <div className="flex items-start justify-between gap-4">
                  {/* Lista A) B) C) D) E) permitindo marcar/desmarcar cada letra localmente */}
                  <div className="flex flex-col gap-1.5 select-none">
                    {LETTERS.map((letter) => {
                      const count = stats.circledCounts[letter];
                      const isMarked = counterLetterMarks[letter];
                      return (
                        <div key={letter} className="flex items-center gap-4 min-h-7">
                          <button
                            type="button"
                            onClick={() => handleToggleCounterLetter(letter)}
                            aria-pressed={isMarked}
                            aria-label={`${isMarked ? 'Desmarcar' : 'Marcar'} letra ${letter} no contador`}
                            title={
                              isMarked
                                ? `Clique para desmarcar a letra ${letter}`
                                : `Clique para marcar a letra ${letter}`
                            }
                            className={`relative font-bold text-xl tracking-tight w-8 h-7 flex items-center justify-center shrink-0 rounded cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 ${
                              isMarked
                                ? 'text-red-700 font-extrabold'
                                : 'text-[#231942] hover:text-red-600 hover:bg-[#43337a]/8'
                            }`}
                          >
                            <span>{letter})</span>
                            {isMarked && (
                              <svg
                                viewBox="0 0 46 32"
                                className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
                                aria-hidden="true"
                              >
                                <ellipse
                                  cx="22"
                                  cy="16"
                                  rx="20"
                                  ry="13.5"
                                  fill="rgba(220, 38, 38, 0.08)"
                                  stroke="#dc2626"
                                  strokeWidth="2.4"
                                  strokeLinecap="round"
                                />
                              </svg>
                            )}
                          </button>

                          {/* Exibe a quantidade de vezes que esta letra foi circulada em vermelho */}
                          <div className="flex items-center gap-2 flex-wrap">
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

                  {LETTERS.some((l) => counterLetterMarks[l]) && (
                    <div className="flex flex-col items-end gap-2 text-right shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setCounterLetterMarks({ A: false, B: false, C: false, D: false, E: false })
                        }
                        className="text-[11px] font-bold text-[#7c2d5e] hover:underline cursor-pointer"
                      >
                        Limpar marcações A–E
                      </button>
                    </div>
                  )}
                </div>

                {/* Indicador de letras marcadas SOMENTE com o círculo (sem traço | e sem cruz +) */}
                <div className="flex flex-wrap items-center justify-between gap-3.5 bg-white/90 border border-[#cfc8e8] rounded-xl px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="inline-block w-5 h-5 rounded-full border-2 border-red-600 bg-red-600/10 shrink-0"
                    />
                    <div>
                      <div className="text-[15px] leading-snug font-extrabold text-[#231942]">
                        Contagem
                      </div>
                      <div className="text-[13.5px] leading-snug font-mono-num font-medium text-[#645982] mt-0.5">
                        {LETTERS.map((l) => `${l}: ${stats.circledOnlyCounts[l]}`).join(' · ')}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="font-mono-num text-2xl font-extrabold text-red-600">
                      {stats.totalCircledOnly}
                    </span>
                    <span className="text-[14.5px] font-semibold text-[#645982] ml-1.5">
                      {stats.totalCircledOnly === 1 ? 'letra' : 'letras'}
                    </span>
                  </div>
                </div>

                {/* Novo CARD: Referência (número de questões do intervalo dividido pelo número de letras pertencentes ao gabarito)
                    Exibido SOMENTE quando existe um gabarito anexado com letras — o botão "Limpar Questões" remove o gabarito e este card desaparece */}
                {stats.totalGabaritoCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3.5 bg-white/90 border border-[#cfc8e8] rounded-xl px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="inline-block w-5 h-5 rounded-full border-2 border-blue-800 bg-blue-800/10 shrink-0"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] leading-snug font-extrabold text-[#231942]">
                          Referência
                        </span>
                        <span className="text-xs font-mono-num font-semibold text-[#534682]">
                          ({totalQuestions} {totalQuestions === 1 ? 'questão' : 'questões'} ÷{' '}
                          {stats.distinctGabaritoLetters} letras ={' '}
                          {stats.referenceQuestionsPerLetter})
                        </span>
                      </div>
                      <div className="text-[13.5px] leading-snug font-mono-num font-medium text-[#645982] mt-0.5">
                        {stats.presentGabaritoLetters
                          .map((l) => `${l}: ${stats.referenceQuestionsPerLetter}`)
                          .join(' · ')}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div>
                      <span className="font-mono-num text-2xl font-extrabold text-blue-900">
                        {stats.referenceQuestionsPerLetter}
                      </span>
                      <span className="text-[14.5px] font-semibold text-[#645982] ml-1.5">
                        por letra
                      </span>
                    </div>
                    <div className="text-xs font-mono-num font-bold text-blue-900/80">
                      {totalQuestions} ÷ {stats.distinctGabaritoLetters} ={' '}
                      {stats.referenceQuestionsPerLetter}
                    </div>
                  </div>
                </div>
                )}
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
                      <span className="text-[17px] leading-tight font-mono-num font-extrabold text-blue-900">
                        Total de Acertos: {stats.hits} de {stats.totalWithGabarito} questões (
                        {stats.totalWithGabarito > 0
                          ? `${Number(((stats.hits / stats.totalWithGabarito) * 100).toFixed(1))
                              .toString()
                              .replace('.', ',')}%`
                          : '0%'}
                        )
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                      {activeQuestionNumbers.map((qNum) => {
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
                          Identificando a numeração e as alternativas corretas do gabarito anexado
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
                          ou clique aqui / arraste um arquivo <strong>PDF</strong> ou <strong>Imagem (PNG, JPG)</strong> — a numeração das questões se adapta automaticamente ao gabarito anexado.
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
