"use client";

import { changePasswordSchema, type ChangePasswordFormData } from "@nextsparkjs/core/lib/validation";
import { useAuth } from "@nextsparkjs/core/hooks/useAuth";
import { useUserProfile } from "@nextsparkjs/core/hooks/useUserProfile";
import { zodResolver } from "@hookform/resolvers/zod";
import { 
  AlertCircle, 
  CheckCircle, 
  Loader2
} from "lucide-react";
import { useState, useCallback, useEffect } from "react";
import { useForm } from "react-hook-form";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";

import { Button } from "@nextsparkjs/core/components/ui/button";
import { Label } from "@nextsparkjs/core/components/ui/label";
import { PasswordInput } from "@nextsparkjs/core/components/ui/password-input";
import { Alert, AlertDescription } from "@nextsparkjs/core/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@nextsparkjs/core/components/ui/card";
import { Checkbox } from "@nextsparkjs/core/components/ui/checkbox";
import { sel } from '@nextsparkjs/core/lib/selectors';
import { useTranslations } from 'next-intl';

// An account with no password sets a first one (#644): its form loads only for it
const SetFirstPasswordForm = dynamic(() => import("@nextsparkjs/core/components/settings/SetFirstPasswordForm"));

function UpdatePasswordPage() {
  const { changePassword, user } = useAuth();
  const { hasPassword, canSetPassword, isLoading: profileLoading } = useUserProfile();
  const router = useRouter();
  const t = useTranslations('settings');
  const tCommon = useTranslations('common');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const form = useForm<ChangePasswordFormData>({
    resolver: zodResolver(changePasswordSchema),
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
        setSuccess(true);
        setStatusMessage(t('password.messages.updateSuccess'));
      }
    } catch {
      const errorMsg = t('password.messages.unexpectedError');
      setError(errorMsg);
      setStatusMessage(`${tCommon('status.error')}: ${errorMsg}`);
    } finally {
      setLoading(false);
    }
  }, [changePassword, t, tCommon]);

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
        {t('password.title')}
      </h1>
      <p
        className="text-muted-foreground mt-1"
      >
        {t('password.description')}
      </p>
    </header>
  );

  if (!profileLoading && user && !hasPassword && canSetPassword) return <SetFirstPasswordForm />;

  // useUserProfile().isLoading includes the session loading: the header and the spinner render meanwhile
  if (!profileLoading && !(user && hasPassword)) return null;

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
                  {t('password.success.title')}
                </h1>
                <p
                  className="text-muted-foreground"
                >
                  {t('password.success.description')}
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
                {t('password.form.title')}
              </CardTitle>
              <CardDescription>
                {t('password.form.description')}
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
              <div className="space-y-2">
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
              </div>

              <div className="space-y-2">
                <Label htmlFor="newPassword">{t('password.form.newPassword')}</Label>
                <PasswordInput
                  {...register("newPassword")}
                  id="newPassword"
                  autoComplete="new-password"
                  placeholder={t('password.form.newPasswordPlaceholder')}
                  showRequirements={true}
                  password={newPassword || ""}
                />
                {errors.newPassword && (
                  <p className="text-sm text-destructive">{errors.newPassword.message}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword">{t('password.form.confirmPassword')}</Label>
                <PasswordInput
                  {...register("confirmPassword")}
                  id="confirmPassword"
                  autoComplete="new-password"
                  placeholder={t('password.form.confirmPasswordPlaceholder')}
                />
                {errors.confirmPassword && (
                  <p className="text-sm text-destructive">{errors.confirmPassword.message}</p>
                )}
              </div>

              {/* Action Section - Checkbox and Button */}
              <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 pt-2">
                <div className="flex items-center space-x-2">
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
                </div>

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
                      {t('password.form.updating')}
                    </>
                  ) : (
                    t('password.form.updateButton')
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