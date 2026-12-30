/**
 * InviteModal.jsx — invitation d'un membre de l'équipe.
 */

import { useState } from 'react';
import { Loader2, UserPlus, X, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { FormField, TextInput, SelectInput } from '@apps/artisan/components/FormFields';

// =============================================================================
// COMPOSANT — InviteModal
// =============================================================================

/**
 * @param {(roleChoisi: string) => boolean} props.suitDesLeadsParDefaut  proposé d'après le rôle, modifiable
 */
export function InviteModal({ open, onClose, onInvite, isInviting, roleOptions, suitDesLeadsParDefaut = () => false }) {
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    effectiveRole: 'technicien',
  });
  const [suitDesLeads, setSuitDesLeads] = useState(null); // null = la proposition du rôle
  const suit = suitDesLeads ?? suitDesLeadsParDefaut(form.effectiveRole);
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});

  const updateField = (field) => (value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: null }));
    if (field === 'effectiveRole') setSuitDesLeads(null); // autre rôle : on repart de sa proposition
  };

  const validate = () => {
    const errs = {};
    if (!form.fullName.trim()) errs.fullName = 'Le nom est requis';
    if (!form.email.trim()) errs.email = "L'email est requis";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()))
      errs.email = 'Email invalide';
    if (!form.password) errs.password = 'Le mot de passe est requis';
    else if (form.password.length < 6)
      errs.password = '6 caractères minimum';
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    const result = await onInvite({ ...form, suitDesLeads: suit });
    if (result?.error) {
      toast.error(result.error.message || "Erreur lors de l'invitation");
    } else {
      toast.success(`${form.fullName.trim()} a été invité avec succès`);
      setForm({ fullName: '', email: '', password: '', effectiveRole: 'technicien' });
      setSuitDesLeads(null);
      setErrors({});
      onClose();
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Overlay */}
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />

      {/* Modal */}
      <div className="relative z-10 w-full max-w-md rounded-xl border border-secondary-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-secondary-900 flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-secondary-400" />
            Inviter un membre
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-secondary-100 transition-colors"
          >
            <X className="w-5 h-5 text-secondary-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label="Nom complet" required error={errors.fullName}>
            <TextInput
              value={form.fullName}
              onChange={updateField('fullName')}
              placeholder="Ex : Jean Dupont"
              disabled={isInviting}
            />
          </FormField>

          <FormField label="Email" required error={errors.email}>
            <TextInput
              type="email"
              value={form.email}
              onChange={updateField('email')}
              placeholder="jean.dupont@exemple.fr"
              disabled={isInviting}
            />
          </FormField>

          <FormField label="Mot de passe temporaire" required error={errors.password}>
            <div className="relative">
              <TextInput
                type={showPassword ? 'text' : 'password'}
                value={form.password}
                onChange={updateField('password')}
                placeholder="Min. 6 caractères"
                disabled={isInviting}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-secondary-400 hover:text-secondary-600"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </FormField>

          <FormField label="Rôle">
            <SelectInput
              value={form.effectiveRole}
              onChange={updateField('effectiveRole')}
              options={roleOptions}
            />
          </FormField>

          <label className="flex items-start gap-2 text-sm text-secondary-800">
            <input
              type="checkbox"
              checked={suit}
              onChange={(e) => setSuitDesLeads(e.target.checked)}
              disabled={isInviting}
              className="mt-0.5 h-4 w-4 rounded border-secondary-300 text-primary-600 focus:ring-primary-500"
            />
            <span>
              Suit des leads
              <span className="block text-xs text-secondary-500">On peut lui en attribuer. Un commercial qui n’en suit aucun ne voit aucun lead.</span>
            </span>
          </label>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isInviting}
              className="px-4 py-2 text-sm font-medium text-secondary-700 bg-white border border-secondary-300 rounded-lg hover:bg-secondary-50 transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isInviting}
              className="px-4 py-2 text-sm font-medium text-white bg-primary-600 rounded-lg hover:bg-primary-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-2"
            >
              {isInviting && <Loader2 className="w-4 h-4 animate-spin" />}
              Inviter
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
