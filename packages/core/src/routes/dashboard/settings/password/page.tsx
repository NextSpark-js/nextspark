"use client";

import { createChangePasswordSchema, type ChangePasswordFormData } from "@nextsparkjs/core/lib/validation-schemas";
import { useAuth } from "@nextsparkjs/core/hooks/useAuth";
import { useUserProfile } from "@nextsparkjs/core/hooks/useUserProfile";
import { zodResolver } from "@hookform/resolvers/zod";
import { 
  AlertCircle, 
  CheckCircle, 
  Loader2
} from "lucide-react";
import { useState, useCallback, useEffect, useContext, useMemo } from "react";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import { QueryClientContext } from "@tanstack/react-query";
import { withBasePath } from "@nextsparkjs/core/lib/base-path";

import { Button } from "@nextsparkjs/core/components/ui/button";
import { Label } from "@nextsparkjs/core/components/ui/label";
import { PasswordInput } from "@nextsparkjs/core/components/ui/password-input";
import { Alert, AlertDescription } from "@nextsparkjs/core/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@nextsparkjs/core/components/ui/card";
import { Checkbox } from "@nextsparkjs/core/components/ui/checkbox";
import { sel } from '@nextsparkjs/core/lib/selectors';
import { useTranslations } from 'next-intl';

// The API's codes for a first password (#644), said from the catalog
const SET_PASSWORD_ERRORS: Record<string, string> = {
  PASSWORD_ALREADY_SET: 'alreadySet',
  PASSWORD_LOGIN_DISABLED: 'disabled',
  AUTHENTICATION_REQUIRED: 'signedOut',
};

function UpdatePasswordPage() {
  const { changePassword, user } = useAuth();
  const { hasPassword, canSetPassword, isLoading: profileLoading } = useUserProfile();
  const router = useRouter();
  const t = useTranslations('settings');
  const tCommon = useTranslations('common');
  const tValidation = useTranslations('validation');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<false | 'set' | 'changed'>(false);
  const [statusMessage, setStatusMessage] = useState('');
  const queryClient = useContext(QueryClientContext);
  // An account with no password sets a first one in this same form, without the current password (#644)
  const first = !hasPassword && canSetPassword;
  const tp = (key: string) => t(first ? `password.setFirst.${key}` : `password.${key}`);

  // The rules say themselves in the language of the interface; the schema asks for 'validation.password.min' and the catalog namespace is already 'validation'
  const changePasswordSchema = useMemo(() => createChangePasswordSchema((key) => tValidation(key.replace(/^validation\./, ''))), [tValidation]);

  const form = useForm<ChangePasswordFormData>({
    // A first password (#644) has no current one: the change rules run with a placeholder that no new password can equal
    // (one space), so its two fields keep their rules and messages without a second schema in this page
    resolver: (values, context, options) => zodResolver(changePasswordSchema)(first ? { ...values, currentPassword: ' ' } : values, context, options),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
      revokeOtherSessions: false,
    },
  });

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = form;

  const newPassword = watch("newPassword");

  const onSubmit = useCallback(async (data: ChangePasswordFormData) => {
    setLoading(true);
    setError(null);
    setStatusMessage(t('password.messages.updating'));

    try {
      if (first) {
        const response = await fetch(withBasePath('/api/user/set-password'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword: data.newPassword }),
        });
        if (response.ok) {
          setSuccess('set');
          setStatusMessage(t('password.setFirst.success.title'));
          // The profile now says the account has a password: the page shows the change form from the next visit
          void queryClient?.invalidateQueries({ queryKey: ['user-profile'] });
        } else {
          const body = await response.json().catch(() => ({}));
          const errorMsg = t(`password.setFirst.errors.${SET_PASSWORD_ERRORS[body.code] ?? 'generic'}`);
          setError(errorMsg);
          setStatusMessage(`${tCommon('status.error')}: ${errorMsg}`);
        }
        return;
      }
      const result = await changePassword(
        data.currentPassword, 
        data.newPassword, 
        data.revokeOtherSessions
      );

      if (!result.success) {
        const errorMsg = result.error || t('password.messages.updateError');
        setError(errorMsg);
        setStatusMessage(`${tCommon('status.error')}: ${errorMsg}`);
      } else {
        setSuccess('changed');
        setStatusMessage(t('password.messages.updateSuccess'));
      }
    } catch {
      const errorMsg = t('password.messages.unexpectedError');
      setError(errorMsg);
      setStatusMessage(`${tCommon('status.error')}: ${errorMsg}`);
    } finally {
      setLoading(false);
    }
  }, [changePassword, t, tCommon, first, queryClient]);

  // Redirects run in an effect: router.push during render reads `location` on the server (prerender).
  // Without a session AuthenticatedDashboardLayout sends the visitor to /login; useAuth reports
  // user: null while the session loads, so this page must not redirect on that.
  // An account with no password that the app cannot give one has nothing to do here
  const mustRedirectToProfile = !!user && !profileLoading && !hasPassword && !canSetPassword;

  useEffect(() => {
    if (mustRedirectToProfile) router.push('/dashboard/settings/profile');
  }, [mustRedirectToProfile, router]);

  // Static text: it paints with the page, not once the profile has loaded
  const header = (
    <header>
      <h1
        className="text-2xl font-bold"
      >
        {tp('title')}
      </h1>
      <p
        className="text-muted-foreground mt-1"
      >
        {tp('description')}
      </p>
    </header>
  );

  // useUserProfile().isLoading includes the session loading: the header and the spinner render meanwhile
  if (!profileLoading && !(user && (hasPassword || canSetPassword))) return null;

  if (success) {
    return (
      <>
        {/* MANDATORY: Screen reader announcements */}
        <div
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {statusMessage}
        </div>

        <div
          className="max-w-4xl"
          data-cy={sel('settings.password.successMessage')}
        >
          <div className="space-y-6">
            <div
              className="text-center space-y-4"
              role="status"
            >
              <div
                className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto"
                role="img"
                aria-label={t('password.success.aria')}
              >
                <CheckCircle className="w-8 h-8 text-green-600" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h1
                  className="text-2xl font-bold"
                >
                  {t(success === 'set' ? 'password.setFirst.success.title' : 'password.success.title')}
                </h1>
                <p
                  className="text-muted-foreground"
                >
                  {t(success === 'set' ? 'password.setFirst.success.description' : 'password.success.description')}
                </p>
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {/* MANDATORY: Screen reader announcements */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {statusMessage}
      </div>

      <div
        className="max-w-4xl space-y-6"
        data-cy={sel('settings.password.container')}
      >
        {header}

        {profileLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            <span className="sr-only">{t('password.loading.verifying')}</span>
          </div>
        ) : (
          <Card
            data-cy={sel('settings.password.form')}
          >
            <CardHeader>
              <CardTitle
                id="password-form-title"
              >
                {tp('form.title')}
              </CardTitle>
              <CardDescription>
                {tp('form.description')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {error && (
                <Alert
                  variant="destructive"
                  className="mb-4"
                  role="alert"
                  aria-live="assertive"
                >
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <form
                onSubmit={handleSubmit(onSubmit)}
                className="space-y-6"
                aria-labelledby="password-form-title"
              >
              {!first && <div className="space-y-2">
                <Label htmlFor="currentPassword">{t('password.form.currentPassword')}</Label>
                  <PasswordInput
                    {...register("currentPassword")}
                    id="currentPassword"
                    autoComplete="current-password"
                    placeholder={t('password.form.currentPasswordPlaceholder')}
                    aria-required="true"
                      data-cy={sel('settings.password.currentPassword')}
                  />
                {errors.currentPassword && (
                  <p className="text-sm text-destructive">{errors.currentPassword.message}</p>
                )}
              </div>}

              <div className="space-y-2">
                <Label htmlFor="newPassword">{tp(first ? 'form.password' : 'form.newPassword')}</Label>
                <PasswordInput
                  {...register("newPassword")}
                  id="newPassword"
                  autoComplete="new-password"
                  placeholder={tp(first ? 'form.passwordPlaceholder' : 'form.newPasswordPlaceholder')}
                  showRequirements={true}
                  password={newPassword || ""}
                />
                {errors.newPassword && (
                  <p className="text-sm text-destructive">{errors.newPassword.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword">{tp('form.confirmPassword')}</Label>
                <PasswordInput
                  {...register("confirmPassword")}
                  id="confirmPassword"
                  autoComplete="new-password"
                  placeholder={tp('form.confirmPasswordPlaceholder')}
                />
                {errors.confirmPassword && (
                  <p className="text-sm text-destructive">{errors.confirmPassword.message}</p>
                )}
              </div>

              {/* Action Section - Checkbox and Button */}
              <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 pt-2">
                {first ? <span /> : <div className="flex items-center space-x-2">
                  {/* Radix's Checkbox is a button: register() never sees it change, so its value is set by hand */}
                  <Checkbox
                    id="revokeOtherSessions"
                    onCheckedChange={(checked: boolean | 'indeterminate') => setValue("revokeOtherSessions", checked === true)}
                  />
                  <Label
                    htmlFor="revokeOtherSessions"
                    className="text-sm font-normal cursor-pointer"
                  >
                    {t('password.form.revokeOtherSessions')}
                  </Label>
                </div>}

                <Button
                  type="submit"
                  disabled={loading}
                  aria-describedby="submit-help"
                  className="w-full md:w-auto"
                  data-cy={sel('settings.password.submitButton')}
                >
                  {loading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                      {tp(first ? 'form.saving' : 'form.updating')}
                    </>
                  ) : (
                    tp(first ? 'form.button' : 'form.updateButton')
                  )}
                </Button>
                <div id="submit-help" className="sr-only">
                  {loading ? t('password.form.submitHelpUpdating') : t('password.form.submitHelp')}
                </div>
              </div>
            </form>
          </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}

// Opt out of static generation due to client-side state

export default UpdatePasswordPage