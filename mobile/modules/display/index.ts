import { requireOptionalNativeModule } from 'expo'

type YugenDisplay = {
    // asks for the panel's fastest mode; [the rate now, the fastest there is]
    fastest(): [number, number]
}

export default requireOptionalNativeModule<YugenDisplay>('YugenDisplay')
