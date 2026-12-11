/* eslint-disable no-global-assign */
import { ECSummaryComponent, ECSummaryComponentBuilder } from '../../src/components/summary.component';
import { findElement, importEasyCreditScript } from '../../src/utils/app.utils';
import { SummaryComponentOptions, WebComponentOptions } from '../../src/types/main';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

// Mock the imported utility functions
jest.mock('../../src/utils/app.utils', () => ({
  ...jest.requireActual<typeof import('../../src/utils/app.utils')>('../../src/utils/app.utils'),
  findElement: jest.fn(),
  importEasyCreditScript: jest.fn(),
}));

// @ts-expect-error: Mock fetch globally
fetch = jest.fn() as jest.Mock;

describe('ECSummaryComponent', () => {
  const baseOptions: WebComponentOptions = {
    processorUrl: 'https://test-processor.com',
    sessionId: 'session123',
  };

  const summaryComponentOptions: SummaryComponentOptions = {
    paymentId: 'payment123',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('ECSummaryComponentBuilder', () => {
    it('should build an ECSummaryComponent with correct options', () => {
      const builder = new ECSummaryComponentBuilder(baseOptions);
      const component = builder.build(summaryComponentOptions);

      expect(component).toBeInstanceOf(ECSummaryComponent);

      expect((component as any).processorUrl).toBe(baseOptions.processorUrl);

      expect((component as any).sessionId).toBe(baseOptions.sessionId);

      expect((component as any).summaryComponentOptions).toBe(summaryComponentOptions);
    });
  });

  describe('ECSummaryComponent', () => {
    let component: ECSummaryComponent;

    beforeEach(() => {
      component = new ECSummaryComponent({
        processorUrl: baseOptions.processorUrl,
        sessionId: baseOptions.sessionId,
        summaryComponentOptions,
      });
    });

    it('should mount the component and render template', async () => {
      const mockPaymentResponse = {
        webShopId: 'shop123',
        amount: 100,
        status: 'success',
        decision: {
          interest: 5,
          totalValue: 105,
          orderValue: 100,
          decisionOutcome: 'APPROVED',
          numberOfInstallments: 3,
          installment: 35,
          lastInstallment: 35,
          mtan: { required: false, successful: true },
          bankAccountCheck: { required: false },
        },
      };

      // Mocking the fetch and utility functions
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: true,
          // @ts-expect-error test
          json: jest.fn().mockResolvedValueOnce(mockPaymentResponse),
        }),
      );

      (findElement as jest.Mock).mockReturnValue({
        insertAdjacentHTML: jest.fn(),
      });

      await component.mount('#selector');

      // Check if importEasyCreditScript is called
      expect(importEasyCreditScript).toHaveBeenCalled();

      // Check if fetch was called with the correct URL and headers
      expect(fetch).toHaveBeenCalledWith(`${baseOptions.processorUrl}/payments/${summaryComponentOptions.paymentId}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Id': baseOptions.sessionId,
        },
      });

      // Check if template was generated and inserted
      const expectedLabel = `<easycredit-checkout-label payment-type="INSTALLMENT" />`;
      const expectedWidget = `
      <easycredit-checkout 
        webshop-id="shop123" 
        amount="100"
        payment-plan="{&quot;interest&quot;:5,&quot;totalValue&quot;:105,&quot;orderValue&quot;:100,&quot;decisionOutcome&quot;:&quot;APPROVED&quot;,&quot;numberOfInstallments&quot;:3,&quot;installment&quot;:35,&quot;lastInstallment&quot;:35,&quot;mtan&quot;:{&quot;required&quot;:false,&quot;successful&quot;:true},&quot;bankAccountCheck&quot;:{&quot;required&quot;:false}}"
        is-active="true" 
        payment-type="INSTALLMENT" 
        alert="" 
      />
    `;

      expect(findElement).toHaveBeenCalledWith('#selector');
      expect(findElement('#selector').insertAdjacentHTML).toHaveBeenNthCalledWith(1, 'beforeend', expectedLabel);
      expect(findElement('#selector').insertAdjacentHTML).toHaveBeenNthCalledWith(2, 'beforeend', expectedWidget);
    });

    it('should handle payment error response and render error message', async () => {
      const mockErrorResponse = {
        statusCode: 400,
        message: 'Payment failed',
        errors: [{ code: 'ERR_PAYMENT', message: 'Invalid payment' }],
      };

      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: false,
          // @ts-expect-error test
          json: jest.fn().mockResolvedValueOnce(mockErrorResponse),
        }),
      );
      (findElement as jest.Mock).mockReturnValue({
        insertAdjacentHTML: jest.fn(),
      });

      await component.mount('#selector');

      const expectedLabel = `<easycredit-checkout-label payment-type="INSTALLMENT" />`;
      const expectedWidget = `
      <easycredit-checkout 
        webshop-id="" 
        amount="0"
        payment-plan=""
        is-active="true" 
        payment-type="INSTALLMENT" 
        alert="Invalid payment" 
      />
    `;
      expect(findElement('#selector').insertAdjacentHTML).toHaveBeenNthCalledWith(1, 'beforeend', expectedLabel);
      expect(findElement('#selector').insertAdjacentHTML).toHaveBeenNthCalledWith(2, 'beforeend', expectedWidget);
    });

    it('should handle negative decision outcome payment and render error message', async () => {
      const mockPaymentResponse = {
        webShopId: 'shop123',
        amount: 100,
        status: 'success',
        decision: {
          interest: 5,
          totalValue: 105,
          orderValue: 100,
          decisionOutcome: 'NEGATIVE',
          numberOfInstallments: 3,
          installment: 35,
          lastInstallment: 35,
          mtan: { required: false, successful: true },
          bankAccountCheck: { required: false },
        },
      };

      // Mocking the fetch and utility functions
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: true,
          // @ts-expect-error test
          json: jest.fn().mockResolvedValueOnce(mockPaymentResponse),
        }),
      );

      (findElement as jest.Mock).mockReturnValue({
        insertAdjacentHTML: jest.fn(),
      });

      await component.mount('#selector');

      const expectedLabel = `<easycredit-checkout-label payment-type="INSTALLMENT" />`;
      const expectedWidget = `
      <easycredit-checkout 
        webshop-id="shop123" 
        amount="100"
        payment-plan=""
        is-active="true" 
        payment-type="INSTALLMENT" 
        alert="Es ist ein Fehler aufgetreten. Es konnte keine Ratenauswahl gefunden werden." 
      />
    `;

      expect(findElement('#selector').insertAdjacentHTML).toHaveBeenNthCalledWith(1, 'beforeend', expectedLabel);
      expect(findElement('#selector').insertAdjacentHTML).toHaveBeenNthCalledWith(2, 'beforeend', expectedWidget);
    });

    describe('bill payment', () => {
      const billPaymentResponse = (decisionOutcome: string) => ({
        webShopId: 'shop123',
        amount: 100,
        status: 'success',
        paymentType: 'BILL_PAYMENT',
        decision: { orderValue: 100, decisionOutcome },
      });

      let element: { insertAdjacentHTML: jest.Mock };

      beforeEach(() => {
        element = { insertAdjacentHTML: jest.fn() };
        (findElement as jest.Mock).mockReturnValue(element);
      });

      it('should render the bill payment label and widget', async () => {
        jest
          .mocked(fetch)
          .mockResolvedValue({ ok: true, json: async () => billPaymentResponse('POSITIVE') } as Response);

        await component.mount('#selector');

        expect(element.insertAdjacentHTML).toHaveBeenNthCalledWith(
          1,
          'beforeend',
          `<easycredit-checkout-label payment-type="BILL" />`,
        );
        expect(element.insertAdjacentHTML).toHaveBeenNthCalledWith(
          2,
          'beforeend',
          expect.stringMatching(/payment-plan="\{&quot;orderValue&quot;:100[\s\S]*payment-type="BILL"[\s\S]*alert=""/),
        );
      });

      it('should not mention installments on a negative decision', async () => {
        jest
          .mocked(fetch)
          .mockResolvedValue({ ok: true, json: async () => billPaymentResponse('NEGATIVE') } as Response);

        await component.mount('#selector');

        expect(element.insertAdjacentHTML).toHaveBeenNthCalledWith(
          2,
          'beforeend',
          expect.stringContaining('alert="Es ist ein Fehler aufgetreten. Die Zahlung per Rechnung ist nicht möglich."'),
        );
      });

      it('should use the payment type passed by the shop on an error response', async () => {
        component = new ECSummaryComponent({
          ...baseOptions,
          summaryComponentOptions: { ...summaryComponentOptions, paymentType: 'BILL_PAYMENT' },
        });
        jest.mocked(fetch).mockResolvedValue({
          ok: false,
          json: async () => ({
            statusCode: 404,
            message: 'Not found',
            errors: [{ code: 'ResourceNotFound', message: 'Not found' }],
          }),
        } as Response);

        await component.mount('#selector');

        expect(element.insertAdjacentHTML).toHaveBeenNthCalledWith(
          1,
          'beforeend',
          `<easycredit-checkout-label payment-type="BILL" />`,
        );
        expect(element.insertAdjacentHTML).toHaveBeenNthCalledWith(
          2,
          'beforeend',
          expect.stringMatching(/payment-type="BILL"[\s\S]*alert="Not found"/),
        );
      });

      it('should prefer the payment type of the payment over the one passed by the shop', async () => {
        component = new ECSummaryComponent({
          ...baseOptions,
          summaryComponentOptions: { ...summaryComponentOptions, paymentType: 'INSTALLMENT_PAYMENT' },
        });
        jest
          .mocked(fetch)
          .mockResolvedValue({ ok: true, json: async () => billPaymentResponse('POSITIVE') } as Response);

        await component.mount('#selector');

        expect(element.insertAdjacentHTML).toHaveBeenNthCalledWith(
          1,
          'beforeend',
          `<easycredit-checkout-label payment-type="BILL" />`,
        );
      });
    });

    it('should reject an unknown payment type', () => {
      expect(() =>
        new ECSummaryComponentBuilder(baseOptions).build({
          ...summaryComponentOptions,
          paymentType: 'BILL' as unknown as SummaryComponentOptions['paymentType'],
        }),
      ).toThrow('Invalid easyCredit paymentType "BILL"');
    });
  });

  describe('attribute escaping', () => {
    const decision = {
      interest: 5,
      totalValue: 105,
      orderValue: 100,
      decisionOutcome: 'APPROVED',
      numberOfInstallments: 3,
    };

    const mountWithResponse = async (body: unknown) => {
      (fetch as jest.Mock).mockImplementation(async () =>
        Promise.resolve({
          ok: true,
          // @ts-expect-error test
          json: jest.fn().mockResolvedValue(body),
        }),
      );
      const container = document.createElement('div');
      (findElement as jest.Mock).mockReturnValue(container);
      await new ECSummaryComponent({
        processorUrl: baseOptions.processorUrl,
        sessionId: baseOptions.sessionId,
        summaryComponentOptions,
      }).mount('#selector');

      return container.querySelector('easycredit-checkout') as Element;
    };

    it('round-trips a message with & and quotes through the attribute', async () => {
      const message = 'Tom & "Jerry" <3';
      const el = await mountWithResponse({
        statusCode: 400,
        message,
        errors: [{ code: 'ERR', message }],
      });

      expect(el.getAttribute('alert')).toBe(message);
    });

    it('keeps the payment plan parseable', async () => {
      const el = await mountWithResponse({ webShopId: 'shop123', amount: 100, status: 'success', decision });

      expect(JSON.parse(el.getAttribute('payment-plan') as string)).toEqual(decision);
    });
  });
});
