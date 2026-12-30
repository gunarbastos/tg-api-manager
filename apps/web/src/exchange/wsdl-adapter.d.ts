declare module "tgam:wsdl-web" {
  interface Operation {
    serviceName: string;
    endpointName: string;
    bindingName: string;
    operationName: string;
    soapVersion: string;
    endpointAddress: string;
    enabled?: boolean;
  }
  interface State {
    error: string | null;
    loadWsdlFromText: (text: string, name: string) => void;
    operations: Operation[];
    requestStates: Record<
      string,
      {
        requestXml: string;
        response: null;
        error: null;
        isExecuting: boolean;
        tryItOut: boolean;
      }
    >;
    setRequestXml: (key: string, text: string) => void;
    setTryItOut: (key: string, enabled: boolean) => void;
  }
  export const store: {
    getState: () => State;
    setState: (patch: Partial<State>) => void;
  };
  export const OperationDetail: import("react").ComponentType<{
    operation: Operation;
    opKey: string;
  }>;
}
