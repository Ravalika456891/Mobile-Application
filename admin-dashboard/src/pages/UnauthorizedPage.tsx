import React from 'react';
import { ShieldAlert, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const UnauthorizedPage: React.FC<{ email: string }> = ({ email }) => {
  const { logout } = useAuth();
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-lg border border-red-100 p-8 text-center">
        <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto mb-4">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h1 className="text-xl font-black text-slate-900">Unauthorized Access</h1>
        <p className="text-sm text-slate-600 mt-2">
          The account <strong>{email}</strong> does not hold an authorized QuickMart staff role.
        </p>
        <p className="text-xs text-slate-500 mt-3 bg-slate-50 p-3 rounded-xl">
          Ask your Super Admin to assign an administrative role in <strong>Staff Management</strong>,
          or provision an initial Super Admin via{' '}
          <code>backend-api/scripts/bootstrap_super_admin.js</code>.
        </p>
        <button
          onClick={logout}
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );
};
