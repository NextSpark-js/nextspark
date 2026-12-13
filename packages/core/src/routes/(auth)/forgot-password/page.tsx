'use client';

import { resetPasswordSchema, type ResetPasswordFormData } from '@nextsparkjs/core/lib/validation';
import { useAuthActions } from '@nextsparkjs/core/hooks/useAuth';
import { useAuthReadiness } from '@nextsparkjs/core/hooks/useAuthReadiness';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, ArrowLeft, CheckCircle, Loader2, Mail } from 'lucide-react';
import Link from 'next/link';
import { useState, useCallback } from 'react';
import { sel } from '@nextsparkjs/core/selectors/auth';
import { useTranslations } from 'next-intl';
import { registrationErrorKey } from '@nextsparkjs/core/lib/auth/registration-error-keys';
import { useForm } from 'react-hook-form';
import { Button } from '@nextsparkjs/core/components/ui/button';
import { Input } from '@nextsparkjs/core/components/ui/input';
import { Label } from '@nextsparkjs/core/components/ui/label';
import { Alert, AlertDescription } from '@nextsparkjs/core/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card';


function ForgotPasswordPage() {
  const { resetPassword } = useAuthActions();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const t = useTranslations('auth');
  const readiness = useAuthReadiness();

  const form = useForm<ResetPasswordFormData>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      email: '',
    },
  });

  const {
    register,
    handleSubmit,
    formState: { errors },
    watch,
  } = form;

  const email = watch('email');

  const onSubmit = useCallback(async (data: ResetPasswordFormData) => {
    setLoading(true);
    setError(null);
    setStatusMessage(t('forgotPassword.messages.sending'));

    try {
      const result = await resetPassword(data.email);

      if (!result.success) {
        const errorKey = registrationErrorKey(result.errorCode);
        const errorMsg = t(errorKey ?? 'forgotPassword.errors.sendFailed');
        setError(errorMsg);
        setStatusMessage(t('forgotPassword.messages.errorPrefix', { error: errorMsg }));
      } else {
        setSuccess(true);
        setStatusMessage(t('forgotPassword.messages.sent'));
      }
    } catch {
      setError(t('forgotPassword.errors.unexpectedError'));
      setStatusMessage(t('forgotPassword.messages.error'));
    } finally {
      setLoading(false);
    }
  }, [resetPassword, t]);

  // Recovery follows the password backend + email delivery (server-derived),
  // not the login UI methods: passwordless apps can still hold password accounts.
  if (
    readiness.state === 'loading' ||
    readiness.state === 'error' ||
    !readiness.capabilities.passwordRecovery
  ) {
    const isLoading = readiness.state === 'loading';
    const isError = readiness.state === 'error';
    return (
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold">{t('forgotPassword.title')}</CardTitle>
          <CardDescription>{t('forgotPassword.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Alert
            role={isLoading ? 'status' : 'alert'}
            aria-live="polite"
            data-cy={sel(
              isLoading
                ? 'auth.forgotPassword.readinessLoading'
                : isError
                  ? 'auth.forgotPassword.readinessError'
                  : 'auth.forgotPassword.unavailable'
            )}
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
            )}
            <AlertDescription>
              {isLoading
                ? t('login.readiness.loading')
                : isError
                  ? t('login.readiness.error')
                  : t('login.readiness.unavailable')}
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>
    );
  }

  if (success) {
    return (
      <>
        <div aria-live="polite" className="sr-only">
          {statusMessage}
        </div>
        <Card
          className="w-full max-w-md"
          data-cy={sel('auth.forgotPassword.successMessage')}
        >
          <CardContent className="pt-6">
          <div className="text-center space-y-4">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle className="w-8 h-8 text-green-600" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-bold">{t('forgotPassword.success.title')}</h2>
              <p className="text-muted-foreground">
                {t.rich('forgotPassword.success.description', { address: email, email: (chunks) => <strong>{chunks}</strong> })}
              </p>
              <p className="text-muted-foreground">
                {t('forgotPassword.success.checkInbox')}
              </p>
            </div>

            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                <strong>{t('forgotPassword.success.didntReceive')}</strong>
                <br />
                • {t('forgotPassword.success.checkSpam')}
                <br />
                • {t('forgotPassword.success.correctEmail')}
                <br />• {t('forgotPassword.success.waitAndRetry')}
              </AlertDescription>
            </Alert>

            <div className="flex gap-2">
              <Button variant="outline" asChild className="flex-1" data-cy={sel('auth.forgotPassword.successBack')}>
                <Link href="/login">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  {t('forgotPassword.success.backToLogin')}
                </Link>
              </Button>
              <Button
                onClick={() => {
                  setSuccess(false);
                  setError(null);
                  form.reset();
                }}
                className="flex-1"
                data-cy={sel('auth.forgotPassword.retryButton')}
              >
                {t('forgotPassword.success.tryAgain')}
              </Button>
            </div>
          </div>
          </CardContent>
        </Card>
      </>
    );
  }

  return (
    <>
      <div aria-live="polite" className="sr-only">
        {statusMessage}
      </div>
      <Card className="w-full max-w-md" data-cy={sel('auth.forgotPassword.form')}>
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold" id="forgot-password-heading">
            {t('forgotPassword.title')}
          </CardTitle>
          <CardDescription>
            {t('forgotPassword.description')}
          </CardDescription>
        </CardHeader>
        <CardContent>
        {error && (
          <Alert variant="destructive" className="mb-4" data-cy={sel('auth.forgotPassword.error')}>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              {error}
              <div className="mt-1 text-sm">
                {t('forgotPassword.errors.checkEmailRetry')}
              </div>
            </AlertDescription>
          </Alert>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">{t('forgotPassword.form.email')}</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                {...register('email')}
                id="email"
                type="email"
                autoComplete="email"
                placeholder={t('forgotPassword.form.emailPlaceholder')}
                className="pl-9"
                data-cy={sel('auth.forgotPassword.email')}
              />
            </div>
            {errors.email && (
              <p className="text-sm text-destructive">
                {errors.email.message}
              </p>
            )}
          </div>

          <Button
            type="submit"
            disabled={loading}
            className="w-full"
            data-cy={sel('auth.forgotPassword.submitButton')}
          >
            {loading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {t('forgotPassword.form.sendingLink')}
              </>
            ) : (
              t('forgotPassword.form.submitButton')
            )}
          </Button>
        </form>

        <div className="text-center mt-4">
          <Link
            href="/login"
            className="inline-flex items-center text-sm text-primary hover:underline"
            data-cy={sel('auth.forgotPassword.backToLogin')}
          >
            <ArrowLeft className="w-4 h-4 mr-1" />
            {t('forgotPassword.backToLogin')}
          </Link>
        </div>
        </CardContent>
      </Card>
    </>
  );
}

// Opt out of static generation due to client-side state

export default ForgotPasswordPage