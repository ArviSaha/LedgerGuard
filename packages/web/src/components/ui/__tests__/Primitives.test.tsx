import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { EmptyState } from '@/components/ui/EmptyState';

describe('UI Primitives', () => {
  describe('Button', () => {
    it('renders text and handles clicks', async () => {
      const user = userEvent.setup();
      const handleClick = vi.fn();
      render(<Button onClick={handleClick}>Submit</Button>);

      const btn = screen.getByRole('button', { name: /submit/i });
      expect(btn).toBeInTheDocument();
      await user.click(btn);
      expect(handleClick).toHaveBeenCalledTimes(1);
    });

    it('disables button when loading is true', () => {
      render(<Button loading>Processing</Button>);
      const btn = screen.getByRole('button');
      expect(btn).toBeDisabled();
      expect(screen.getByText('Loading')).toBeInTheDocument();
    });

    it('renders with variants', () => {
      const { rerender } = render(<Button variant="primary">Primary</Button>);
      expect(screen.getByRole('button')).toHaveClass('bg-[var(--lg-accent)]');

      rerender(<Button variant="danger">Danger</Button>);
      expect(screen.getByRole('button')).toHaveClass('bg-[var(--lg-error)]');
    });
  });

  describe('Badge', () => {
    it('renders label with accessible text', () => {
      render(<Badge variant="success">Active</Badge>);
      expect(screen.getByText('Active')).toBeInTheDocument();
    });
  });

  describe('Card', () => {
    it('renders composed card structure', () => {
      render(
        <Card>
          <CardHeader>
            <CardTitle>System Health</CardTitle>
          </CardHeader>
          <CardContent>
            <p>All services operational.</p>
          </CardContent>
        </Card>
      );
      expect(screen.getByText('System Health')).toBeInTheDocument();
      expect(screen.getByText('All services operational.')).toBeInTheDocument();
    });
  });

  describe('Input', () => {
    it('renders with label and displays error message with alert role', () => {
      render(
        <Input
          label="Tenant Identifier"
          error="Tenant slug is already taken"
          placeholder="acme-corp"
        />
      );
      expect(screen.getByLabelText('Tenant Identifier')).toBeInTheDocument();
      const errorMsg = screen.getByRole('alert');
      expect(errorMsg).toHaveTextContent('Tenant slug is already taken');
    });
  });

  describe('EmptyState', () => {
    it('renders title, description and action', async () => {
      const user = userEvent.setup();
      const handleAction = vi.fn();
      render(
        <EmptyState
          title="No transactions"
          description="Transactions will appear here."
          action={{ label: 'Refresh', onClick: handleAction }}
        />
      );
      expect(screen.getByText('No transactions')).toBeInTheDocument();
      expect(screen.getByText('Transactions will appear here.')).toBeInTheDocument();

      const actionBtn = screen.getByRole('button', { name: /refresh/i });
      await user.click(actionBtn);
      expect(handleAction).toHaveBeenCalledTimes(1);
    });
  });
});

