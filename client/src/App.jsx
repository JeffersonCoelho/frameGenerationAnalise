import React, { useState, useEffect, useRef } from 'react';
import History from './History.jsx';

function App() {
  const [file, setFile] = useState(null);
  const [intervalSec, setIntervalSec] = useState(1);
  const [loading, setLoading] = useState(false);
  const [images, setImages] = useState([]);
  const [error, setError] = useState('');
  const [jobId, setJobId] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  const [pollingStatus, setPollingStatus] = useState('');
  const [evaluation, setEvaluation] = useState(null);
  const pollIntervalRef = useRef(null);
  const timeoutRef = useRef(null);

  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const handleSelectHistory = (historyItem) => {
    if (historyItem.status === 'completed') {
      setEvaluation(historyItem);
      setImages(historyItem.frames || []);
      setJobId(historyItem.id);
      setError('');
      setPollingStatus('');
      setEvaluating(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setError(`A avaliação ${historyItem.id} não foi concluída (status: ${historyItem.status}).`);
      setEvaluation(null);
      setImages([]);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setImages([]);
    setEvaluation(null);
    setJobId('');
    setPollingStatus('');
    if (!file) {
      setError('Selecione um vídeo');
      return;
    }
    const form = new FormData();
    form.append('video', file);
    form.append('intervalSec', String(intervalSec));
    try {
      setLoading(true);
      const res = await fetch('http://localhost:5000/upload', {
        method: 'POST',
        body: form,
      });
      if (!res.ok) throw new Error('Falha ao processar vídeo');
      const data = await res.json();
      setImages(data.frames || []);
      setJobId(data.id || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleEvaluate = async () => {
    setError('');
    setEvaluation(null);
    setPollingStatus('');
    if (!jobId) {
      setError('Nenhum conjunto de frames para avaliar');
      return;
    }
    try {
      setEvaluating(true);

      const res = await fetch('http://localhost:5000/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: jobId, maxFrames: 12 }),
      });

      if (res.status !== 202) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Erro ${res.status}: Falha ao adicionar avaliação na fila`);
      }

      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);

      pollIntervalRef.current = setInterval(async () => {
        try {
          const statusRes = await fetch(`http://localhost:5000/evaluate/${jobId}`);
          if (!statusRes.ok) {
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
            throw new Error('Falha ao verificar status da avaliação');
          }

          const statusData = await statusRes.json();
          setPollingStatus(statusData.status);

          if (statusData.status === 'completed') {
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
            setEvaluation(statusData);
            setEvaluating(false);
          } else if (statusData.status === 'failed') {
            if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
            setError(statusData.error || 'Falha ao avaliar imagens');
            setEvaluating(false);
          }
        } catch (err) {
          if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
          if (timeoutRef.current) clearTimeout(timeoutRef.current);
          setError(err.message);
          setEvaluating(false);
        }
      }, 3000);

      timeoutRef.current = setTimeout(() => {
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
        setError('Timeout: A avaliação está demorando muito. Tente novamente mais tarde.');
        setEvaluating(false);
      }, 5 * 60 * 1000);

    } catch (err) {
      setError(err.message);
      setEvaluating(false);
    }
  };

  const getButtonText = () => {
    if (!evaluating) return 'Avaliar estado de conservação do veículo';
    switch (pollingStatus) {
      case 'pending':
        return 'Aguardando na fila...';
      case 'processing':
        return 'Processando avaliação...';
      default:
        return 'Iniciando avaliação...';
    }
  };

  return (
    <div className="min-h-full">
      <div className="max-w-7xl mx-auto p-6">
        <h1 className="text-2xl font-semibold mb-4">snapAuto</h1>
        <form onSubmit={handleSubmit} className="space-y-4 bg-white p-4 rounded shadow">
          <div>
            <label className="block text-sm font-medium mb-1">Vídeo</label>
            <input
              type="file"
              accept="video/*"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="block w-full text-sm file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-sm file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Intervalo (segundos)</label>
            <input
              type="number"
              min="1"
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value))}
              className="w-32 rounded border px-2 py-1"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center rounded bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {loading ? 'Extraindo Frames...' : 'Enviar e Extrair Frames'}
          </button>
          {error && <p className="text-red-600 text-sm mt-2">{error}</p>}
        </form>

        {!!images.length && (
          <div className="mt-4">
            <button
              onClick={handleEvaluate}
              disabled={evaluating}
              className="inline-flex items-center rounded bg-emerald-600 px-4 py-2 text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {getButtonText()}
            </button>
          </div>
        )}

        {!!images.length && (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <h2 className="text-lg font-semibold mb-4">Frames Extraídos</h2>
              <div className="grid grid-cols-2 gap-4">
                {images.map((src, i) => (
                  <img key={i} src={src} alt={`frame-${i}`} className="w-full h-auto rounded border" />
                ))}
              </div>
            </div>

            <div className="bg-white rounded shadow min-h-[400px]">
              {evaluation ? (
                (() => {
                  const result = evaluation.result || {};
                  const evaluationId = evaluation.id || 'N/A';
                  return (
                    <div className="p-4">
                      <div className="flex justify-between items-center mb-4">
                        <h2 className="text-xl font-semibold">Laudo da Avaliação</h2>
                        <a
                          href={`http://localhost:5000/evaluate/${evaluationId}/pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          download={`laudo-snapAuto-${evaluationId}.pdf`}
                          className="inline-flex items-center rounded bg-blue-600 px-3 py-1.5 text-xs text-white hover:bg-blue-700"
                        >
                          Baixar Laudo (PDF)
                        </a>
                      </div>
                      <div className="mb-4 p-3 bg-gray-50 rounded text-sm">
                        <p><strong>ID da Avaliação:</strong> {evaluationId}</p>
                      </div>
                      {result.legal_status && (
                        <div className={`mb-4 p-4 rounded-lg border-2 ${
                          result.legal_status === 'aprovado' ? 'bg-green-50 border-green-500' :
                          result.legal_status === 'condicionado' ? 'bg-yellow-50 border-yellow-500' :
                          'bg-red-50 border-red-500'
                        }`}>
                          <div className="flex items-center justify-between mb-2">
                            <span className="font-bold text-lg">
                              Status Legal: {result.legal_status.toUpperCase()}
                            </span>
                            {result.overall_score !== undefined && (
                              <span className="text-2xl font-bold">
                                {result.overall_score}/100
                              </span>
                            )}
                          </div>
                          {result.legal_status_reason && (
                            <p className="text-sm mt-2">{result.legal_status_reason}</p>
                          )}
                        </div>
                      )}
                      {result.conservation_status && (
                        <div className="mb-4 p-3 bg-blue-50 rounded">
                          <h3 className="font-semibold mb-1">Estado de Conservação Geral</h3>
                          <p className="text-lg capitalize font-medium">{result.conservation_status}</p>
                        </div>
                      )}
                      {(result.bodywork_score !== undefined || result.paint_score !== undefined || 
                        result.glass_lights_score !== undefined || result.tires_wheels_score !== undefined) && (
                        <div className="mb-4">
                          <h3 className="font-semibold mb-3">Avaliação por Categoria</h3>
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                            {result.bodywork_score !== undefined && (
                              <div className="bg-gray-50 p-3 rounded border">
                                <div className="text-xs text-gray-600 mb-1">Carroceria</div>
                                <div className="text-lg font-semibold">{result.bodywork_score}/100</div>
                              </div>
                            )}
                            {result.paint_score !== undefined && (
                              <div className="bg-gray-50 p-3 rounded border">
                                <div className="text-xs text-gray-600 mb-1">Pintura</div>
                                <div className="text-lg font-semibold">{result.paint_score}/100</div>
                              </div>
                            )}
                            {result.glass_lights_score !== undefined && (
                              <div className="bg-gray-50 p-3 rounded border">
                                <div className="text-xs text-gray-600 mb-1">Vidros/Faróis</div>
                                <div className="text-lg font-semibold">{result.glass_lights_score}/100</div>
                              </div>
                            )}
                            {result.tires_wheels_score !== undefined && (
                              <div className="bg-gray-50 p-3 rounded border">
                                <div className="text-xs text-gray-600 mb-1">Pneus/Rodas</div>
                                <div className="text-lg font-semibold">{result.tires_wheels_score}/100</div>
                              </div>
                            )}
                            {result.interior_score !== undefined && result.interior_score !== null && (
                              <div className="bg-gray-50 p-3 rounded border">
                                <div className="text-xs text-gray-600 mb-1">Interior</div>
                                <div className="text-lg font-semibold">{result.interior_score}/100</div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                      {result.damages_detected && result.damages_detected.length > 0 && (
                        <div className="mb-4 p-4 bg-red-50 rounded border border-red-200">
                          <h3 className="font-semibold mb-2 text-red-700">Danos Detectados</h3>
                          <ul className="list-disc list-inside space-y-1 text-sm">
                            {result.damages_detected.map((damage, i) => (
                              <li key={i} className="text-red-800">{damage}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {result.recommendations && result.recommendations.length > 0 && (
                        <div className="mb-4 p-4 bg-blue-50 rounded border border-blue-200">
                          <h3 className="font-semibold mb-2 text-blue-700">Recomendações</h3>
                          <ul className="list-disc list-inside space-y-1 text-sm">
                            {result.recommendations.map((rec, i) => (
                              <li key={i} className="text-blue-800">{rec}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {result.best_frames && result.best_frames.length > 0 && (
                        <div className="p-3 bg-gray-50 rounded">
                          <h3 className="font-semibold mb-2">Frames Utilizados na Análise</h3>
                          <ul className="space-y-2 text-sm">
                            {result.best_frames.map((frame, i) => (
                              <li key={i} className="bg-white p-2 rounded border">
                                <span className="font-medium text-gray-700">{frame.filename || `Frame ${i + 1}`}:</span>
                                <span className="ml-2 text-gray-600">{frame.reason}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <div className="p-6 text-center text-gray-500">
                  {evaluating ? (
                    <div>
                      <p className="text-lg mb-2">{getButtonText()}</p>
                      <div className="mt-4 animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600 mx-auto"></div>
                    </div>
                  ) : (
                    <div>
                      <p className="text-lg mb-2">Avaliação do Estado de Conservação</p>
                      <p className="text-sm">Os resultados da avaliação aparecerão aqui.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="max-w-7xl mx-auto p-6 mt-8">
        <History onSelect={handleSelectHistory} />
      </div>
    </div>
  );
}

export default App;
