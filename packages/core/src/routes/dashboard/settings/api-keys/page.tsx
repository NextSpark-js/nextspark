"use client";

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@nextsparkjs/core/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card';
import { Badge } from '@nextsparkjs/core/components/ui/badge';
import { Alert, AlertDescription } from '@nextsparkjs/core/components/ui/alert';
import { Skeleton } from '@nextsparkjs/core/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@nextsparkjs/core/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@nextsparkjs/core/components/ui/dropdown-menu';
import {
  AlertTriangle,
  Copy,
  Eye,
  EyeOff,
  Key,
  Lock,
  MoreVertical,
  Plus,
  Trash2,
  Activity
} from 'lucide-react';
import { CreateApiKeyDialog } from '@nextsparkjs/core/components/api/keys/CreateApiKeyDialog';
import { ApiKeyDisplay } from '@nextsparkjs/core/components/api/keys/ApiKeyDisplay';
import { toast } from 'sonner';
import { sel } from '@nextsparkjs/core/lib/selectors'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { formatLocaleNumber } from '@nextsparkjs/core/lib/i18n/format'
import { useQuotaCheck } from '@nextsparkjs/core/hooks/useQuotaCheck'
import { FEATURES } from '@nextsparkjs/core/lib/config/build-features'
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'

// Asked only where a plan can refuse it: a project with no plans, or that maps no feature to it, makes no request
const PLAN_GATES_KEYS = BILLING_REGISTRY.plans.length > 0 && !!BILLING_REGISTRY.actionMappings.features?.['api.generate_key'];

interface ApiKey {
  id: string;
  keyPrefix: string;
  name: string;
  scopes: string[];
  status: 'active' | 'inactive' | 'expired';
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  usage_stats: {
    total_requests: number;
    last_24h: number;
    avg_response_time: number | null;
  };
}

interface NewApiKeyResponse {
  id: string;
  name: string;
  key: string;
  scopes: string[];
  warning: string;
}

function ApiKeysPage() {
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [newApiKey, setNewApiKey] = useState<NewApiKeyResponse | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; name: string } | null>(null);
  // The menu item that opened the dialog is gone when it closes, so focus goes back to that key's menu button
  const revokedFrom = useRef('');
  const queryClient = useQueryClient();
  const locale = useLocale();
  const t = useTranslations('settings.apiKeys');
  const tBilling = useTranslations('billing.quota');
  // The API refuses to create a key when the team's plan does not include it (#745): say so before the form
  const { isFeatureBlocked, isLoading: checkingPlan } = useQuotaCheck('api.generate_key', PLAN_GATES_KEYS);

  // Fetch API keys
  const { data: apiKeys, isLoading, error } = useQuery<ApiKey[]>({
    queryKey: ['api-keys'],
    queryFn: async () => {
      const response = await fetch(withBasePath('/api/v1/api-keys'));
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || t('fetchError'));
      }
      const result = await response.json();
      return result.data;
    }
  });

  // Revoke API key mutation
  const revokeApiKey = useMutation({
    mutationFn: async (keyId: string) => {
      const response = await fetch(withBasePath(`/api/v1/api-keys/${keyId}`), {
        method: 'DELETE'
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || t('revokeError'));
      }
      return response.json();
    },
    onSuccess: (data) => {
      toast.success(t('revoked', { name: data.data.name }));
      queryClient.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (error) => {
      toast.error(t('revokeFailed', { message: error.message }));
    }
  });

  // Toggle API key status
  const toggleApiKey = useMutation({
    mutationFn: async ({ keyId, status }: { keyId: string; status: 'active' | 'inactive' }) => {
      const response = await fetch(withBasePath(`/api/v1/api-keys/${keyId}`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || t('updateError'));
      }
      return response.json();
    },
    onSuccess: (data) => {
      toast.success(t(data.data.status === 'active' ? 'activated' : 'deactivated', { name: data.data.name }));
      queryClient.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (error) => {
      toast.error(t('updateFailed', { message: error.message }));
    }
  });

  const handleCreateSuccess = (apiKeyData: NewApiKeyResponse) => {
    setNewApiKey(apiKeyData);
    setShowCreateDialog(false);
    queryClient.invalidateQueries({ queryKey: ['api-keys'] });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast.success(t('copied'));
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const getScopeColor = (scope: string) => {
    if (scope === '*') return 'destructive';
    if (scope.includes('admin')) return 'secondary';
    if (scope.includes('write') || scope.includes('delete')) return 'default';
    return 'outline';
  };

  if (error) {
    const isPermissionError = error.message.includes('Insufficient permissions');

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">{t('title')}</h1>
          <p className="text-muted-foreground">
            {t('description')}
          </p>
        </div>
        <Alert variant={isPermissionError ? "default" : "destructive"}>
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>
            {isPermissionError ? (
              <div>
                <strong>{t('restrictedTitle')}</strong>
                <p className="mt-1">
                  {t('restrictedDescription')}
                </p>
              </div>
            ) : (
              t('loadError', { message: error.message })
            )}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-cy={sel('settings.apiKeys.container')}>
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-2xl font-bold" data-cy={sel('settings.apiKeys.header')}>{t('title')}</h1>
          <p className="text-muted-foreground">
            {t('description')}
          </p>
        </div>
        {!isFeatureBlocked && (
          <Button onClick={() => setShowCreateDialog(true)} disabled={checkingPlan} data-cy={sel('settings.apiKeys.createButton')}>
            <Plus className="h-4 w-4 mr-2" />
            {t('createButton')}
          </Button>
        )}
      </div>

      {isFeatureBlocked && (
        <Alert data-cy="api-keys-plan-notice">
          <Lock className="h-4 w-4" />
          <AlertDescription>
            <strong>{tBilling('featureNotIncluded')}</strong>
            <p className="mt-1">{tBilling('featureNotIncludedDetail')}</p>
            {FEATURES.billing && (
              <Link href="/dashboard/settings/plans" className="mt-2 inline-block underline">{tBilling('viewPlans')}</Link>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* New API Key Display */}
      {newApiKey && (
        <ApiKeyDisplay
          apiKey={newApiKey.key}
          keyName={newApiKey.name}
          warning={newApiKey.warning}
          onClose={() => setNewApiKey(null)}
        />
      )}

      {/* API Keys List */}
      <div className="grid gap-4" data-cy={sel('settings.apiKeys.list.container')}>
        {isLoading ? (
          // Loading skeletons
          Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} data-cy={sel('settings.apiKeys.list.skeleton')}>
              <CardHeader>
                <div className="flex justify-between items-start">
                  <div className="space-y-2">
                    <Skeleton className="h-5 w-32" />
                    <Skeleton className="h-4 w-64" />
                  </div>
                  <Skeleton className="h-8 w-20" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-4 w-32" />
                </div>
              </CardContent>
            </Card>
          ))
        ) : apiKeys?.length === 0 ? (
          <Card data-cy={sel('settings.apiKeys.list.empty')}>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Key className="h-12 w-12 text-muted-foreground mb-4" />
              <h3 className="text-lg font-semibold mb-2">{t('emptyTitle')}</h3>
              <p className="text-muted-foreground text-center mb-4">
                {t('emptyDescription')}
              </p>
              {!isFeatureBlocked && (
                <Button onClick={() => setShowCreateDialog(true)} disabled={checkingPlan} data-cy={sel('settings.apiKeys.createButton')}>
                  <Plus className="h-4 w-4 mr-2" />
                  {t('createFirst')}
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          apiKeys?.map((apiKey) => (
            <Card key={apiKey.id} data-cy={sel('settings.apiKeys.row.container', { id: apiKey.id })}>
              <CardHeader>
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                    <CardTitle className="text-lg flex items-center gap-2" data-cy={sel('settings.apiKeys.row.name', { id: apiKey.id })}>
                      {apiKey.name}
                    </CardTitle>
                    <CardDescription className="font-mono text-xs break-all" data-cy={sel('settings.apiKeys.row.prefix', { id: apiKey.id })}>
                      {apiKey.keyPrefix}••••••••••••••••••••••••••••••••••••••••••••••••••••
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ml-2 h-6 w-6 p-0"
                        aria-label={t('copyPrefix', { name: apiKey.name })}
                        onClick={() => copyToClipboard(apiKey.keyPrefix)}
                        data-cy={sel('settings.apiKeys.row.copyPrefix', { id: apiKey.id })}
                      >
                        <Copy className="h-3 w-3" />
                      </Button>
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={apiKey.status === 'active' ? "default" : "secondary"} data-cy={sel('settings.apiKeys.row.status', { id: apiKey.id })}>
                      {t(`status.${apiKey.status}`)}
                    </Badge>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" aria-label={t('menu.openMenu', { name: apiKey.name })} data-cy={sel('settings.apiKeys.row.menu.trigger', { id: apiKey.id })}>
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" data-cy={sel('settings.apiKeys.row.menu.content', { id: apiKey.id })}>
                        <DropdownMenuItem
                          onClick={() => setSelectedKey(apiKey.id)}
                          data-cy={sel('settings.apiKeys.row.menu.viewDetails', { id: apiKey.id })}
                        >
                          <Eye className="h-4 w-4 mr-2" />
                          {t('menu.viewDetails')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => toggleApiKey.mutate({
                            keyId: apiKey.id,
                            status: apiKey.status === 'active' ? 'inactive' : 'active'
                          })}
                          disabled={toggleApiKey.isPending}
                          data-cy={sel('settings.apiKeys.row.menu.toggle', { id: apiKey.id })}
                        >
                          {apiKey.status === 'active' ? (
                            <>
                              <EyeOff className="h-4 w-4 mr-2" />
                              {t('menu.deactivate')}
                            </>
                          ) : (
                            <>
                              <Eye className="h-4 w-4 mr-2" />
                              {t('menu.activate')}
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => { revokedFrom.current = apiKey.id; setRevokeTarget({ id: apiKey.id, name: apiKey.name }); }}
                          disabled={revokeApiKey.isPending}
                          className="text-destructive"
                          data-cy={sel('settings.apiKeys.row.menu.revoke', { id: apiKey.id })}
                        >
                          <Trash2 className="h-4 w-4 mr-2" />
                          {t('menu.revoke')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {/* Scopes */}
                  <div data-cy={sel('settings.apiKeys.row.scopes', { id: apiKey.id })}>
                    <strong className="text-sm">{t('permissions')}</strong>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {apiKey.scopes.map((scope) => (
                        <Badge
                          key={scope}
                          variant={getScopeColor(scope)}
                          className="text-xs"
                          data-cy={sel('settings.apiKeys.row.scope', { id: apiKey.id, scope })}
                        >
                          {scope}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  {/* Usage Stats */}
                  <div className="grid grid-cols-3 gap-4 text-sm" data-cy={sel('settings.apiKeys.row.stats.container', { id: apiKey.id })}>
                    <div data-cy={sel('settings.apiKeys.row.stats.totalRequests', { id: apiKey.id })}>
                      <div className="text-muted-foreground">{t('stats.totalRequests')}</div>
                      <div className="font-semibold">{formatLocaleNumber(apiKey.usage_stats.total_requests, locale)}</div>
                    </div>
                    <div data-cy={sel('settings.apiKeys.row.stats.last24h', { id: apiKey.id })}>
                      <div className="text-muted-foreground">{t('stats.last24h')}</div>
                      <div className="font-semibold">{formatLocaleNumber(apiKey.usage_stats.last_24h, locale)}</div>
                    </div>
                    <div data-cy={sel('settings.apiKeys.row.stats.avgTime', { id: apiKey.id })}>
                      <div className="text-muted-foreground">{t('stats.avgTime')}</div>
                      <div className="font-semibold">
                        {apiKey.usage_stats.avg_response_time
                          ? `${Math.round(apiKey.usage_stats.avg_response_time)}ms`
                          : t('notAvailable')
                        }
                      </div>
                    </div>
                  </div>

                  {/* Metadata */}
                  <div className="text-sm text-muted-foreground space-y-1" data-cy={sel('settings.apiKeys.row.metadata.container', { id: apiKey.id })}>
                    <div data-cy={sel('settings.apiKeys.row.metadata.createdAt', { id: apiKey.id })}>{t('created', { date: formatDate(apiKey.createdAt) })}</div>
                    {apiKey.lastUsedAt && (
                      <div data-cy={sel('settings.apiKeys.row.metadata.lastUsed', { id: apiKey.id })}>{t('lastUsed', { date: formatDate(apiKey.lastUsedAt) })}</div>
                    )}
                    {apiKey.expiresAt && (
                      <div data-cy={sel('settings.apiKeys.row.metadata.expiresAt', { id: apiKey.id })}>{t('expires', { date: formatDate(apiKey.expiresAt) })}</div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>

      {/* Create API Key Dialog */}
      <CreateApiKeyDialog
        open={showCreateDialog}
        onClose={() => setShowCreateDialog(false)}
        onSuccess={handleCreateSuccess}
      />

      {/* Revoke confirmation: the key stops working at once, so it is named before it is revoked */}
      <Dialog open={!!revokeTarget} onOpenChange={(open) => { if (!open) setRevokeTarget(null); }}>
        <DialogContent
          data-cy={sel('settings.apiKeys.revokeDialog.container')}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.querySelector<HTMLElement>(`[data-cy="${sel('settings.apiKeys.row.menu.trigger', { id: revokedFrom.current })}"]`)?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('revokeDialog.title', { name: revokeTarget?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('revokeDialog.description')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)}>
              {t('revokeDialog.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={revokeApiKey.isPending}
              data-cy={sel('settings.apiKeys.revokeDialog.confirmButton')}
              onClick={() => {
                if (revokeTarget) revokeApiKey.mutate(revokeTarget.id);
                setRevokeTarget(null);
              }}
            >
              {t('revokeDialog.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* API Key Details Dialog */}
      {selectedKey && (
        <ApiKeyDetailsDialog
          keyId={selectedKey}
          open={!!selectedKey}
          onClose={() => setSelectedKey(null)}
        />
      )}
    </div>
  );
}

// Componente para mostrar detalles de API key
function ApiKeyDetailsDialog({
  keyId,
  open,
  onClose
}: {
  keyId: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('settings.apiKeys');
  const locale = useLocale();
  const { data: keyDetails, isLoading } = useQuery({
    queryKey: ['api-key-details', keyId],
    queryFn: async () => {
      const response = await fetch(withBasePath(`/api/v1/api-keys/${keyId}`));
      if (!response.ok) throw new Error(t('details.fetchError'));
      const result = await response.json();
      return result.data;
    },
    enabled: open
  });

  return (
    <Dialog open={open} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl" data-cy={sel('settings.apiKeys.detailsDialog.container')}>
        <DialogHeader>
          <DialogTitle data-cy={sel('settings.apiKeys.detailsDialog.title')}>{t('details.title')}</DialogTitle>
          <DialogDescription>
            {t('details.description')}
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="space-y-4" data-cy={sel('settings.apiKeys.detailsDialog.loading')}>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : keyDetails ? (
          <div className="space-y-6" data-cy={sel('settings.apiKeys.detailsDialog.content')}>
            {/* Basic Info */}
            <div data-cy={sel('settings.apiKeys.detailsDialog.basicInfo.container')}>
              <h4 className="font-semibold mb-2">{t('details.basicInfo')}</h4>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-muted-foreground">{t('details.name')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.basicInfo.name')}>{keyDetails.name}</div>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('details.status')}</span>
                  <div>
                    <Badge variant={keyDetails.status === 'active' ? "default" : "secondary"} data-cy={sel('settings.apiKeys.detailsDialog.basicInfo.status')}>
                      {t(`status.${keyDetails.status}`)}
                    </Badge>
                  </div>
                </div>
              </div>
            </div>

            {/* Usage Statistics */}
            <div data-cy={sel('settings.apiKeys.detailsDialog.stats.container')}>
              <h4 className="font-semibold mb-2 flex items-center gap-2">
                <Activity className="h-4 w-4" />
                {t('details.usageStats')}
              </h4>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-muted-foreground">{t('details.totalRequests')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.stats.totalRequests')}>{formatLocaleNumber(keyDetails.usage_stats.total_requests, locale)}</div>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('details.last24h')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.stats.last24h')}>{formatLocaleNumber(keyDetails.usage_stats.last_24h, locale)}</div>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('details.last7d')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.stats.last7d')}>{formatLocaleNumber(keyDetails.usage_stats.last_7d, locale)}</div>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('details.last30d')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.stats.last30d')}>{formatLocaleNumber(keyDetails.usage_stats.last_30d, locale)}</div>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('details.avgResponse')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.stats.avgTime')}>
                    {keyDetails.usage_stats.avg_response_time
                      ? `${Math.round(keyDetails.usage_stats.avg_response_time)}ms`
                      : t('notAvailable')
                    }
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('details.successRate')}</span>
                  <div className="font-medium" data-cy={sel('settings.apiKeys.detailsDialog.stats.successRate')}>
                    {keyDetails.usage_stats.success_rate
                      ? `${Math.round(keyDetails.usage_stats.success_rate)}%`
                      : t('notAvailable')
                    }
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export default ApiKeysPage
