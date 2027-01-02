import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { InstagramConnectDialog } from '../../src/components/InstagramConnectDialog';
import { api } from '../../src/services/api';
import '../../src/styles.css';
window.qaStatus = { connected: false };
api.startInstagramConnection = async (brandId, expectedUsername) => {
  window.qaRequest = { brandId, expectedUsername };
  if (window.qaFail) throw new Error('Connection temporarily unavailable. Try again.');
  return { authorizationUrl: 'https://www.instagram.com/oauth/authorize?client_id=synthetic' };
};
api.getInstagramStatus = async () => window.qaStatus;
function Preview() {
  const [open, setOpen] = useState(true);
  const [status, setStatus] = useState('');
  return <main className="min-h-screen bg-slate-50 p-8"><h1>Instagram connection preview</h1><p>Isolated UI fixture with simulated provider responses.</p><button onClick={() => setOpen(true)}>Connect Instagram</button><p role="status">{status}</p>{open && <InstagramConnectDialog brandId="qa-workspace" onClose={() => setOpen(false)} onConnected={result => { setStatus(`Connected to @${result.connection.username}`); setOpen(false); }} />}</main>;
}
createRoot(document.getElementById('root')).render(<Preview />);
