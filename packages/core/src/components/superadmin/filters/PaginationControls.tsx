"use client";

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from '../../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/select';
import { sel } from '../../../lib/test';
import { fillText, useCommonText, useMessageText } from '../../../lib/i18n/common-text';

interface PaginationControlsProps {
  page: number;
  totalPages: number;
  total: number;
  limit: number;
  onPageChange: (page: number) => void;
  onLimitChange?: (limit: number) => void;
  showPageSize?: boolean;
  pageSizeOptions?: number[];
  /** Context for selectors: 'users' | 'teams' | 'subscriptions' */
  context: 'users' | 'teams' | 'subscriptions';
}

/**
 * PaginationControls Component
 *
 * Server-side pagination controls with page navigation and optional page size selector.
 */
export function PaginationControls({
  page,
  totalPages,
  total,
  limit,
  onPageChange,
  onLimitChange,
  showPageSize = true,
  pageSizeOptions = [10, 20, 50, 100],
  context,
}: PaginationControlsProps) {
  const firstPageText = useCommonText('a11y', 'firstPage', 'First page');
  const previousPageText = useCommonText('a11y', 'previousPage', 'Previous page');
  const nextPageText = useCommonText('a11y', 'nextPage', 'Next page');
  const lastPageText = useCommonText('a11y', 'lastPage', 'Last page');
  const noResultsText = useMessageText('superadmin.pagination.noResults', 'No results');
  const showingText = useMessageText('superadmin.pagination.showing', 'Showing {start} to {end} of {total} results');
  const rowsPerPageText = useMessageText('superadmin.pagination.rowsPerPage', 'Rows per page:');
  const pageOfText = useMessageText('superadmin.pagination.pageOf', 'Page {page} of {total}');
  const startItem = total === 0 ? 0 : (page - 1) * limit + 1;
  const endItem = Math.min(page * limit, total);

  const canGoPrevious = page > 1;
  const canGoNext = page < totalPages;

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2 py-4">
      {/* Results info */}
      <div className="text-sm text-muted-foreground">
        {total === 0 ? (
          noResultsText
        ) : (
          // the numbers are bold wherever the translation puts them
          showingText.split(/(\{start\}|\{end\}|\{total\})/).map((part, i) =>
            part === "{start}" || part === "{end}" || part === "{total}" ? (
              <span key={i} className="font-medium">{{ "{start}": startItem, "{end}": endItem, "{total}": total }[part]}</span>
            ) : (
              part
            )
          )
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {/* Page size selector */}
        {showPageSize && onLimitChange && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">{rowsPerPageText}</span>
            <Select
              value={String(limit)}
              onValueChange={(value: string) => onLimitChange(Number(value))}
            >
              <SelectTrigger className="h-8 w-[70px]" data-cy={sel(`superadmin.${context}.pagination.pageSize`)}>
                <SelectValue placeholder={String(limit)} />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Page info */}
        <div className="text-sm text-muted-foreground">
          {fillText(pageOfText, { page, total: totalPages || 1 })}
        </div>

        {/* Navigation buttons */}
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => onPageChange(1)}
            disabled={!canGoPrevious}
            data-cy={sel(`superadmin.${context}.pagination.first`)}
          >
            <ChevronsLeft className="h-4 w-4" />
            <span className="sr-only">{firstPageText}</span>
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => onPageChange(page - 1)}
            disabled={!canGoPrevious}
            data-cy={sel(`superadmin.${context}.pagination.prev`)}
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="sr-only">{previousPageText}</span>
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => onPageChange(page + 1)}
            disabled={!canGoNext}
            data-cy={sel(`superadmin.${context}.pagination.next`)}
          >
            <ChevronRight className="h-4 w-4" />
            <span className="sr-only">{nextPageText}</span>
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="h-8 w-8"
            onClick={() => onPageChange(totalPages)}
            disabled={!canGoNext}
            data-cy={sel(`superadmin.${context}.pagination.last`)}
          >
            <ChevronsRight className="h-4 w-4" />
            <span className="sr-only">{lastPageText}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
