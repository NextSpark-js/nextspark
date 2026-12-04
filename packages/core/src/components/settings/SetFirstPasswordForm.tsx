'use client'

/**
 * The password page of an account that has no password (it signed up with an email code or with Google): it sets a first
 * one, with no "current password" to ask for (#644). The page renders this instead of its change form, on demand.
 */
import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { AlertCircle, CheckCircle, Loader2 } from 'lucide-react'
import { createNewPasswordSchema } from '../../lib/validation-schemas'
import { withBasePath } from '../../lib/base-path'
import { sel } from '../../lib/selectors'
import { Alert, AlertDescription } from '../ui/alert'
import { Button } from '../ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card'
import { Label } from '../ui/label'
import { PasswordInput } from '../ui/password-input'

const ERROR_KEYS: Record<string, string> = {
  PASSWORD_ALREADY_SET: 'alreadySet',
  PASSWORD_LOGIN_DISABLED: 'disabled',
  AUTHENTICATION_REQUIRED: 'signedOut',
}

export default function SetFirstPasswordForm() {
  const t = useTranslations('settings.password.setFirst')
  const tValidation = useTranslations('validation')
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  // The profile says the account has a password only once it is refetched: a refetch here would replace this page's
  // confirmation with the change form, so it is asked for when the user leaves
  const doneRef = useRef(false)
  useEffect(() => () => { if (doneRef.current) queryClient.invalidateQueries({ queryKey: ['user-profile'] }) }, [queryClient])

  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<{ password: string; confirmPassword: string }>({
    // the schema asks for 'validation.password.min', and the catalog namespace is already 'validation'
    resolver: zodResolver(createNewPasswordSchema((key) => tValidation(key.replace(/^validation\./, '')))),
    defaultValues: { password: '', confirmPassword: '' },
  })

  const onSubmit = async ({ password }: { password: string }) => {
    setError(null)
    try {
      const response = await fetch(withBasePath('/api/user/set-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: password }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        setError(t(`errors.${ERROR_KEYS[body.code] ?? 'generic'}`))
        return
      }
      doneRef.current = true
      setDone(true)
    } catch {
      setError(t('errors.generic'))
    }
  }

  if (done) {
    return (
      <div className="max-w-4xl text-center space-y-4" role="status" data-cy={sel('settings.password.successMessage')}>
        <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto">
          <CheckCircle className="w-8 h-8 text-green-600" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold">{t('success.title')}</h1>
        <p className="text-muted-foreground">{t('success.description')}</p>
      </div>
    )
  }

  return (
    <div className="max-w-4xl space-y-6" data-cy={sel('settings.password.container')}>
      <header>
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <p className="text-muted-foreground mt-1">{t('description')}</p>
      </header>
      <Card data-cy={sel('settings.password.form')}>
        <CardHeader>
          <CardTitle id="set-password-form-title">{t('form.title')}</CardTitle>
          <CardDescription>{t('form.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <Alert variant="destructive" className="mb-4" role="alert">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" aria-labelledby="set-password-form-title">
            <div className="space-y-2">
              <Label htmlFor="newPassword">{t('form.password')}</Label>
              <PasswordInput
                {...register('password')}
                id="newPassword"
                autoComplete="new-password"
                placeholder={t('form.passwordPlaceholder')}
                showRequirements={true}
                password={watch('password') || ''}
                data-cy={sel('settings.password.newPassword')}
              />
              {errors.password && <p className="text-sm text-destructive">{errors.password.message}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">{t('form.confirmPassword')}</Label>
              <PasswordInput
                {...register('confirmPassword')}
                id="confirmPassword"
                autoComplete="new-password"
                placeholder={t('form.confirmPasswordPlaceholder')}
                data-cy={sel('settings.password.confirmPassword')}
              />
              {errors.confirmPassword && <p className="text-sm text-destructive">{errors.confirmPassword.message}</p>}
            </div>
            <div className="flex md:justify-end">
              <Button type="submit" disabled={isSubmitting} className="w-full md:w-auto" data-cy={sel('settings.password.submitButton')}>
                {isSubmitting ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />{t('form.saving')}</>) : t('form.button')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
