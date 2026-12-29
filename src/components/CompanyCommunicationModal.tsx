import React, { useState } from 'react';
import { Mail, Send, X } from 'lucide-react';
import {
  AdminCommunication,
  CommunicationCategory,
  Company,
  INTELSENSE_SUPPORT_EMAIL,
} from '../types';

interface CompanyCommunicationModalProps {
  company: Company;
  communications: AdminCommunication[];
  onSend: (params: {
    subject: string;
    category: CommunicationCategory;
    body: string;
  }) => Promise<void>;
  onClose: () => void;
}

export const CompanyCommunicationModal: React.FC<CompanyCommunicationModalProps> = ({
  company,
  communications,
  onSend,
  onClose,
}) => {
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<CommunicationCategory>('trial_extension');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !body.trim()) return;
    setSending(true);
    try {
      await onSend({ subject: subject.trim(), category, body: body.trim() });
      setSubject('');
      setBody('');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              Contact Intelsense Admin
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              All communications are handled by{' '}
              <a
                href={`mailto:${INTELSENSE_SUPPORT_EMAIL}`}
                className="font-mono text-[#0B4DD8] hover:underline"
              >
                {INTELSENSE_SUPPORT_EMAIL}
              </a>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Topic
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CommunicationCategory)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="trial_extension">Extend Free Trial (1w – 1m)</option>
                <option value="camera_quota">Request Additional RTSP Cameras</option>
                <option value="model_weights">Custom PPE Weights Request</option>
                <option value="general_support">General Support</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Subject
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Request 1-month trial extension"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Message to {INTELSENSE_SUPPORT_EMAIL}
            </label>
            <textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={`Company: ${company.companyName} — describe your request...`}
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              required
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <a
              href={`mailto:${INTELSENSE_SUPPORT_EMAIL}?subject=${encodeURIComponent(
                `[Safety Vision] ${company.companyName}: ${subject}`
              )}`}
              className="inline-flex items-center gap-1.5 text-xs text-[#0B4DD8] hover:underline"
            >
              <Mail className="w-3.5 h-3.5" />
              Email directly via mailto
            </a>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B4DD8] hover:bg-[#083CB0] rounded-lg disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? 'Sending...' : 'Send to Admin'}
            </button>
          </div>
        </form>

        {communications.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-2.5">
            <h4 className="text-xs font-semibold text-slate-700">
              Recent Threads
            </h4>
            {communications.map((msg) => (
              <div
                key={msg.messageId}
                className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{msg.subject}</span>
                  <span className="font-mono text-[11px] capitalize text-slate-600">
                    {msg.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-slate-600">{msg.body}</p>
                {msg.adminReply && (
                  <p className="mt-1.5 p-2 bg-blue-50 text-[#072B7A] rounded">
                    <span className="font-semibold">admin@intelsense.org:</span> {msg.adminReply}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
