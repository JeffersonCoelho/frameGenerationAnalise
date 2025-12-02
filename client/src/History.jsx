import React, { useState, useEffect } from 'react';
import PropTypes from 'prop-types';

function History({ onSelect }) {
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        setLoading(true);
        const res = await fetch('http://localhost:5000/evaluations');
        if (!res.ok) {
          throw new Error('Falha ao carregar histórico');
        }
        const data = await res.json();
        setHistory(data);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchHistory();
  }, []);

  const handleKeyDown = (e, item) => {
    if (e.key === 'Enter' || e.key === ' ') {
      onSelect(item);
    }
  };

  if (loading) {
    return <div className="text-center p-4">Carregando histórico...</div>;
  }

  if (error) {
    return <div className="text-center p-4 text-red-500">{error}</div>;
  }

  if (history.length === 0) {
    return <div className="text-center p-4 text-gray-500">Nenhuma avaliação no histórico.</div>;
  }

  const getStatusClass = (status) => {
    switch (status) {
      case 'completed':
        return 'bg-green-100 text-green-800';
      case 'failed':
        return 'bg-red-100 text-red-800';
      case 'processing':
        return 'bg-yellow-100 text-yellow-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  return (
    <div className="bg-white p-4 rounded shadow">
      <h2 className="text-xl font-semibold mb-4">Histórico de Avaliações</h2>
      <ul className="space-y-3">
        {history.map((evalItem) => (
          <button
            key={evalItem.id}
            onClick={() => onSelect(evalItem)}
            onKeyDown={(e) => handleKeyDown(e, evalItem)}
            className="p-3 rounded-lg border hover:bg-gray-50 cursor-pointer transition-colors w-full text-left"
          >
            <div className="flex justify-between items-center">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-indigo-600 truncate">ID: {evalItem.id}</p>
                <p className="text-xs text-gray-500">
                  Data: {new Date(evalItem.createdAt).toLocaleString('pt-BR')}
                </p>
              </div>
              <div className="flex items-center ml-4">
                 <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${getStatusClass(evalItem.status)}`}>
                   {evalItem.status}
                 </span>
              </div>
            </div>
          </button>
        ))}
      </ul>
    </div>
  );
}

History.propTypes = {
  onSelect: PropTypes.func.isRequired,
};

export default History;