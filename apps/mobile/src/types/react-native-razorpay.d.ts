// The package ships its own TypeScript source under src/ but does not declare it in package.json.
declare module 'react-native-razorpay' {
  import type { PaymentSuccessData, RazorpayOptions } from 'react-native-razorpay/src/types';
  const RazorpayCheckout: {
    open(options: RazorpayOptions): Promise<PaymentSuccessData>;
  };
  export default RazorpayCheckout;
}
