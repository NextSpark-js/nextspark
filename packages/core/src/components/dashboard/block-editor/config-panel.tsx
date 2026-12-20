'use client'

import { useState, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from '../../ui/collapsible'
import { ScrollArea } from '../../ui/scroll-area'
import { Input } from '../../ui/input'
import { Textarea } from '../../ui/textarea'
import { Label } from '../../ui/label'
import { Badge } from '../../ui/badge'
import { Button } from '../../ui/button'
import { Checkbox } from '../../ui/checkbox'
import {
  ChevronDown,
  FileText,
  Image,
  Tag,
  Search,
  Settings2,
  Plus,
  Trash2,
  Loader2
} from 'lucide-react'
import { cn } from '../../../lib/utils'
import { sel } from '../../../lib/test'
import type { ClientEntityConfig } from '@nextsparkjs/registries/entity-registry.client'
import type { PageSettings } from './editor-extensions'
import { SimpleRelationSelect } from '../../ui/simple-relation-select'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../ui/select'
import { withBasePathIfInApp } from '../../../lib/base-path'
import { useTaxonomyOptions } from '../../../hooks/useTaxonomyOptions'

interface TaxonomyItem {
  id: string
  name: string
  slug: string
  color?: string
}

export interface ConfigPanelProps {
  entityConfig: ClientEntityConfig
  entityFields: Record<string, unknown>
  /** Fields hidden from the user's role (#671): not shown, so nothing is typed in them */
  hiddenFields?: string[]
  onEntityFieldChange: (field: string, value: unknown) => void
  pageSettings: PageSettings
  onPageSettingsChange: (settings: PageSettings) => void
}

/**
 * ConfigPanel - Settings view for the center column
 *
 * Combines entity fields and SEO/meta settings in a single scrollable panel
 * with two collapsible sections.
 */
export function ConfigPanel({
  entityConfig,
  entityFields,
  hiddenFields = [],
  onEntityFieldChange,
  pageSettings,
  onPageSettingsChange
}: ConfigPanelProps) {
  const t = useTranslations('admin.builder')
  const tSettings = useTranslations('admin.pages.settings')

  // Collapsible section states
  const [entityFieldsOpen, setEntityFieldsOpen] = useState(true)
  const [seoOpen, setSeoOpen] = useState(true)
  const [customFieldsOpen, setCustomFieldsOpen] = useState(true)

  // Get sidebar field definitions
  const sidebarFields = entityConfig.builder?.sidebarFields || []

  // Taxonomies config
  const taxonomyTypes = entityConfig.taxonomies?.types || []
  const taxonomiesEnabled = entityConfig.taxonomies?.enabled && taxonomyTypes.length > 0
  const firstTaxonomy = taxonomyTypes[0]
  // post_category -> post-categories (the route's name), tag -> tags
  const taxonomyApiPath = firstTaxonomy?.type.replace('_', '-').replace(/y?$/, m => (m ? 'ies' : 's'))

  // Fetch taxonomies
  const { data: taxonomyData, isLoading: taxonomyLoading } = useTaxonomyOptions(taxonomyApiPath, !!taxonomiesEnabled)

  const taxonomyItems: TaxonomyItem[] = taxonomyData?.data || []
  const currentCategories = (entityFields.categories as string[]) || []

  // Show entity fields section?
  const showEntityFieldsSection = useMemo(() => {
    return sidebarFields.length > 0 || taxonomiesEnabled
  }, [sidebarFields.length, taxonomiesEnabled])

  // Show SEO section?
  const showSeoSection = entityConfig.builder?.seo !== false
  const shown = (field: string) => !hiddenFields.includes(field)

  // Field renderer for entity fields
  const renderField = (fieldName: string) => {
    if (!shown(fieldName)) return null
    const value = entityFields[fieldName] as string | undefined

    // Check for explicit field config (relation/select support)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sidebarFieldsConfig = (entityConfig.builder as any)?.sidebarFieldsConfig as Array<{
      name: string
      type: string
      label?: string
      relation?: { entity: string; titleField: string; userFiltered?: boolean; limit?: number; filter?: Record<string, string> }
      options?: Array<{ value: string; label: string }>
      /** Show this field only when another field has a specific value */
      conditionalOn?: { field: string; value: string | string[] }
    }> | undefined
    const fieldConfig = sidebarFieldsConfig?.find(f => f.name === fieldName)

    // Conditional visibility: hide field if condition not met
    if (fieldConfig?.conditionalOn) {
      const { field: depField, value: depValue } = fieldConfig.conditionalOn
      const currentDepValue = entityFields[depField] as string | undefined
      const allowedValues = Array.isArray(depValue) ? depValue : [depValue]
      if (!currentDepValue || !allowedValues.includes(currentDepValue)) {
        return null
      }
    }

    const fieldLabel = fieldConfig?.label
      || fieldName.charAt(0).toUpperCase() + fieldName.slice(1).replace(/([A-Z])/g, ' $1')

    // Relation field: render combobox selector
    if (fieldConfig?.type === 'relation' && fieldConfig.relation) {
      return (
        <div key={fieldName} className="space-y-2">
          <Label htmlFor={fieldName}>{fieldLabel}</Label>
          <SimpleRelationSelect
            id={fieldName}
            entityType={fieldConfig.relation.entity}
            titleField={fieldConfig.relation.titleField}
            value={value || undefined}
            onChange={(v) => onEntityFieldChange(fieldName, v ?? null)}
            userFiltered={fieldConfig.relation.userFiltered}
            placeholder={t('sidebar.select')}
            limit={fieldConfig.relation.limit}
            filter={fieldConfig.relation.filter}
          />
        </div>
      )
    }

    // Select field: render dropdown with options
    if (fieldConfig?.type === 'select' && fieldConfig.options) {
      return (
        <div key={fieldName} className="space-y-2">
          <Label htmlFor={fieldName}>{fieldLabel}</Label>
          <Select value={value || ''} onValueChange={(v) => onEntityFieldChange(fieldName, v)}>
            <SelectTrigger id={fieldName}>
              <SelectValue placeholder={t('sidebar.select')} />
            </SelectTrigger>
            <SelectContent>
              {fieldConfig.options.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )
    }

    const isTextarea = fieldName.toLowerCase().includes('excerpt') ||
      fieldName.toLowerCase().includes('description') ||
      fieldName.toLowerCase().includes('summary')

    const isImage = fieldName.toLowerCase().includes('image') ||
      fieldName.toLowerCase().includes('thumbnail') ||
      fieldName.toLowerCase().includes('photo')

    if (isTextarea) {
      return (
        <div key={fieldName} className="space-y-2">
          <Label htmlFor={fieldName} className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-muted-foreground" />
            {fieldLabel}
          </Label>
          <Textarea
            id={fieldName}
            value={value || ''}
            onChange={(e) => onEntityFieldChange(fieldName, e.target.value)}
            placeholder={t('placeholders.excerpt')}
            rows={4}
            className="resize-none"
            data-cy={sel('blockEditor.configPanel.entityFieldsSection.field', { name: fieldName })}
          />
        </div>
      )
    }

    if (isImage) {
      return (
        <div key={fieldName} className="space-y-2">
          <Label htmlFor={fieldName} className="flex items-center gap-2">
            <Image className="h-4 w-4 text-muted-foreground" />
            {fieldLabel}
          </Label>
          <Input
            id={fieldName}
            type="url"
            value={value || ''}
            onChange={(e) => onEntityFieldChange(fieldName, e.target.value)}
            placeholder={t('placeholders.imageUrl')}
            data-cy={sel('blockEditor.configPanel.entityFieldsSection.field', { name: fieldName })}
          />
          {value && (
            <div className="mt-2 rounded-md border overflow-hidden">
              <img
                src={withBasePathIfInApp(value)}
                alt={fieldLabel}
                className="w-full h-32 object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).style.display = 'none'
                }}
              />
            </div>
          )}
        </div>
      )
    }

    return (
      <div key={fieldName} className="space-y-2">
        <Label htmlFor={fieldName}>{fieldLabel}</Label>
        <Input
          id={fieldName}
          value={value || ''}
          onChange={(e) => onEntityFieldChange(fieldName, e.target.value)}
          data-cy={sel('blockEditor.configPanel.entityFieldsSection.field', { name: fieldName })}
        />
      </div>
    )
  }

  // Category handlers
  const handleCategoryClick = useCallback((categoryId: string) => {
    const newCategories = currentCategories.includes(categoryId)
      ? currentCategories.filter(id => id !== categoryId)
      : [...currentCategories, categoryId]
    onEntityFieldChange('categories', newCategories)
  }, [currentCategories, onEntityFieldChange])

  // Custom fields handlers - use pageSettings directly
  const handleAddCustomField = useCallback(() => {
    onPageSettingsChange({
      seo: pageSettings.seo || {},
      customFields: [...(pageSettings.customFields || []), { key: '', value: '' }]
    })
  }, [pageSettings, onPageSettingsChange])

  const handleUpdateCustomField = useCallback((index: number, field: 'key' | 'value', value: string) => {
    const newFields = (pageSettings.customFields || []).map((f, i) =>
      i === index ? { ...f, [field]: value } : f
    )
    onPageSettingsChange({
      seo: pageSettings.seo || {},
      customFields: newFields
    })
  }, [pageSettings, onPageSettingsChange])

  const handleRemoveCustomField = useCallback((index: number) => {
    onPageSettingsChange({
      seo: pageSettings.seo || {},
      customFields: (pageSettings.customFields || []).filter((_, i) => i !== index)
    })
  }, [pageSettings, onPageSettingsChange])

  return (
    <div
      data-cy={sel('blockEditor.configPanel.container')}
      className="h-full bg-background"
    >
      <ScrollArea
        data-cy={sel('blockEditor.configPanel.scroll')}
        className="h-full"
      >
        <div className="max-w-4xl mx-auto p-6 space-y-4">
          {/* Entity Fields Section */}
          {showEntityFieldsSection && (
            <Collapsible
              open={entityFieldsOpen}
              onOpenChange={setEntityFieldsOpen}
              data-cy={sel('blockEditor.configPanel.entityFieldsSection.container')}
              className="bg-card rounded-lg border"
            >
              <CollapsibleTrigger
                data-cy={sel('blockEditor.configPanel.entityFieldsSection.trigger')}
                className="flex items-center justify-between w-full p-4 hover:bg-accent/50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  <h3 className="font-semibold">{t('config.entityFields')}</h3>
                </div>
                <ChevronDown className={cn(
                  'h-4 w-4 text-muted-foreground transition-transform',
                  entityFieldsOpen && 'rotate-180'
                )} />
              </CollapsibleTrigger>
              <CollapsibleContent
                data-cy={sel('blockEditor.configPanel.entityFieldsSection.content')}
              >
                <div className="space-y-6 px-4 pb-4 pt-2 border-t">
                  {/* Entity specific fields */}
                  {sidebarFields.length > 0 && (
                    <div className="space-y-4">
                      {sidebarFields.map(fieldName => renderField(fieldName))}
                    </div>
                  )}

                  {/* Taxonomies */}
                  {taxonomiesEnabled && firstTaxonomy && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Tag className="h-4 w-4 text-muted-foreground" />
                        <Label>{firstTaxonomy.label || t('sidebar.categories.title')}</Label>
                      </div>

                      {taxonomyLoading ? (
                        <div className="flex items-center justify-center py-4">
                          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                        </div>
                      ) : taxonomyItems.length === 0 ? (
                        <p className="text-xs text-muted-foreground">{t('sidebar.noCategories')}</p>
                      ) : (
                        <div className="space-y-2">
                          {taxonomyItems.map(item => (
                            <div
                              key={item.id}
                              className="flex items-center gap-2 rounded-md border p-2 hover:bg-accent transition-colors cursor-pointer"
                              onClick={() => handleCategoryClick(item.id)}
                            >
                              <Checkbox
                                checked={currentCategories.includes(item.id)}
                                onCheckedChange={() => handleCategoryClick(item.id)}
                              />
                              <span className="text-sm flex-1">{item.name}</span>
                              {item.color && (
                                <div
                                  className="h-3 w-3 rounded-full"
                                  style={{ backgroundColor: item.color }}
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Selected categories badges */}
                      {currentCategories.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-2">
                          {currentCategories.map(catId => {
                            const cat = taxonomyItems.find(t => t.id === catId)
                            return cat ? (
                              <Badge
                                key={cat.id}
                                variant="secondary"
                                className="cursor-pointer"
                                onClick={() => handleCategoryClick(cat.id)}
                                style={cat.color ? { backgroundColor: cat.color, color: '#fff' } : undefined}
                              >
                                {cat.name} ×
                              </Badge>
                            ) : null
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* SEO Section */}
          {showSeoSection && (
            <Collapsible
              open={seoOpen}
              onOpenChange={setSeoOpen}
              data-cy={sel('blockEditor.configPanel.seoSection.container')}
              className="bg-card rounded-lg border"
            >
              <CollapsibleTrigger
                data-cy={sel('blockEditor.configPanel.seoSection.trigger')}
                className="flex items-center justify-between w-full p-4 hover:bg-accent/50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <Search className="h-4 w-4 text-muted-foreground" />
                  <h3 className="font-semibold">{t('config.seo')}</h3>
                </div>
                <ChevronDown className={cn(
                  'h-4 w-4 text-muted-foreground transition-transform',
                  seoOpen && 'rotate-180'
                )} />
              </CollapsibleTrigger>
              <CollapsibleContent
                data-cy={sel('blockEditor.configPanel.seoSection.content')}
              >
                <div className="space-y-6 px-4 pb-4 pt-2 border-t">
                  {/* Meta Title */}
                  {shown('seoTitle') && (
                    <div className="space-y-2">
                      <Label htmlFor="meta-title">{tSettings('seo.metaTitle')}</Label>
                      <Input
                        id="meta-title"
                        value={(entityFields.seoTitle as string) || ''}
                        onChange={(e) => onEntityFieldChange('seoTitle', e.target.value)}
                        placeholder={tSettings('seo.metaTitlePlaceholder')}
                        data-cy={sel('blockEditor.configPanel.seoSection.metaTitle')}
                      />
                      <p className="text-xs text-muted-foreground">
                        {tSettings('seo.metaTitleHint')}
                      </p>
                    </div>
                  )}

                  {/* Meta Description */}
                  {shown('seoDescription') && (
                    <div className="space-y-2">
                      <Label htmlFor="meta-description">{tSettings('seo.metaDescription')}</Label>
                      <Textarea
                        id="meta-description"
                        value={(entityFields.seoDescription as string) || ''}
                        onChange={(e) => onEntityFieldChange('seoDescription', e.target.value)}
                        placeholder={tSettings('seo.metaDescriptionPlaceholder')}
                        rows={3}
                        data-cy={sel('blockEditor.configPanel.seoSection.metaDescription')}
                      />
                      <p className="text-xs text-muted-foreground">
                        {(entityFields.seoDescription as string)?.length || 0}/160 {tSettings('seo.characters')}
                      </p>
                    </div>
                  )}

                  {/* Meta Keywords */}
                  {shown('seoKeywords') && (
                    <div className="space-y-2">
                      <Label htmlFor="meta-keywords">{tSettings('seo.metaKeywords')}</Label>
                      <Input
                        id="meta-keywords"
                        value={(entityFields.seoKeywords as string) || ''}
                        onChange={(e) => onEntityFieldChange('seoKeywords', e.target.value)}
                        placeholder={tSettings('seo.metaKeywordsPlaceholder')}
                        data-cy={sel('blockEditor.configPanel.seoSection.metaKeywords')}
                      />
                    </div>
                  )}

                  {/* OG Image */}
                  {shown('ogImage') && (
                    <div className="space-y-2">
                      <Label htmlFor="og-image">{tSettings('seo.ogImage')}</Label>
                      <Input
                        id="og-image"
                        value={(entityFields.ogImage as string) || ''}
                        onChange={(e) => onEntityFieldChange('ogImage', e.target.value)}
                        placeholder={tSettings('seo.ogImagePlaceholder')}
                        data-cy={sel('blockEditor.configPanel.seoSection.ogImage')}
                      />
                    </div>
                  )}

                  {/* data-cy: builder-config-seo-noindex, builder-config-seo-nofollow (written out here, not in the shared selector registry, so the dashboard routes carry no extra bytes) */}
                  {(['noindex', 'nofollow'] as const).filter(shown).map((flag) => (
                    <div key={flag} className="flex items-start gap-3">
                      <Checkbox
                        id={`seo-${flag}`}
                        checked={entityFields[flag] === true}
                        onCheckedChange={(checked) => onEntityFieldChange(flag, checked === true)}
                        data-cy={`builder-config-seo-${flag}`}
                      />
                      <div className="space-y-1">
                        <Label htmlFor={`seo-${flag}`}>{tSettings(`seo.${flag}`)}</Label>
                        <p className="text-xs text-muted-foreground">{tSettings(`seo.${flag}Hint`)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}

          {/* Custom Fields Section */}
          <Collapsible
            open={customFieldsOpen}
            onOpenChange={setCustomFieldsOpen}
            data-cy={sel('blockEditor.configPanel.customFieldsSection.container')}
            className="bg-card rounded-lg border"
          >
            <CollapsibleTrigger
              data-cy={sel('blockEditor.configPanel.customFieldsSection.trigger')}
              className="flex items-center justify-between w-full p-4 hover:bg-accent/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Settings2 className="h-4 w-4 text-muted-foreground" />
                <h3 className="font-semibold">{tSettings('customFields.title')}</h3>
              </div>
              <ChevronDown className={cn(
                'h-4 w-4 text-muted-foreground transition-transform',
                customFieldsOpen && 'rotate-180'
              )} />
            </CollapsibleTrigger>
            <CollapsibleContent
              data-cy={sel('blockEditor.configPanel.customFieldsSection.content')}
            >
              <div className="space-y-4 px-4 pb-4 pt-2 border-t">
                {(pageSettings.customFields || []).length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    {tSettings('customFields.empty')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {(pageSettings.customFields || []).map((field, index) => (
                      <div key={index} className="flex gap-2 items-start">
                        <div className="flex-1">
                          <Input
                            value={field.key}
                            onChange={(e) => handleUpdateCustomField(index, 'key', e.target.value)}
                            placeholder={tSettings('customFields.keyPlaceholder')}
                            className="font-mono text-sm"
                            data-cy={sel('blockEditor.configPanel.customFieldsSection.fieldKey', { index })}
                          />
                        </div>
                        <div className="flex-1">
                          <Input
                            value={field.value}
                            onChange={(e) => handleUpdateCustomField(index, 'value', e.target.value)}
                            placeholder={tSettings('customFields.valuePlaceholder')}
                            data-cy={sel('blockEditor.configPanel.customFieldsSection.fieldValue', { index })}
                          />
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="shrink-0 text-muted-foreground hover:text-destructive"
                          onClick={() => handleRemoveCustomField(index)}
                          data-cy={sel('blockEditor.configPanel.customFieldsSection.fieldRemove', { index })}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleAddCustomField}
                  className="w-full"
                  data-cy={sel('blockEditor.configPanel.customFieldsSection.addButton')}
                >
                  <Plus className="h-4 w-4 mr-2" />
                  {tSettings('customFields.add')}
                </Button>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>
      </ScrollArea>
    </div>
  )
}
