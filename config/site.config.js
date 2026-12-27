/**
 * This file contains the configuration used for customising the website, such as the folder to share,
 * the title, used Google fonts, site icons, contact info, etc.
 */
module.exports = {
  // This is what we use to identify who you are when you are initialising the website for the first time.
  // Make sure this is exactly the same as the email address you use to sign into your Microsoft account.
  // You can also put this in your Vercel's environment variable `NEXT_PUBLIC_USER_PRINCIPAL_NAME` if you worry about
  // your email being exposed in public.
  userPrincipalName: process.env.NEXT_PUBLIC_USER_PRINCIPAL_NAME || '',

  // [OPTIONAL] This is the website icon to the left of the title inside the navigation bar. It should be placed under the
  // /public directory of your GitHub project (not your OneDrive folder!), and referenced here by its relative path to /public.
  icons: '/icons/128.png',

  // Prefix for KV Storage
  kvPrefix: process.env.KV_PREFIX || '',

  // The name of your website. Present alongside your icon.
  title: 'Dock',

  // The folder that you are to share publicly with onedrive-vercel-index. Use '/' if you want to share your root folder.
  baseDirectory: '/',

  // [OPTIONAL] This represents the maximum number of items to show in one page. Use it if you want to paginate the file list.
  maxItems: 100,

  // [OPTIONAL] You can set a custom sort order for the file list. Use 'name' | 'size' | 'modified' here.
  // If you want to use the name to sort, it will be in ascending order.
  // If you want to use the size to sort, it will be in ascending order.
  // If you want to use the modified time to sort, it will be in descending order.
  sortBy: 'name',

  // [OPTIONAL] You can set a custom sort order for the file list. Use 'asc' | 'desc' here.
  // If you set this to 'desc', it will be in descending order.
  // If you set this to 'asc', it will be in ascending order.
  sortOrder: 'desc',

  // [OPTIONAL] The font for the website. You can set a custom font here.
  // It is recommended to use a font that is available in Google Fonts.
  googleFontSans: '',

  // [OPTIONAL] The footer component. Use an empty string to hide the footer.
  footer: '',

  // [OPTIONAL] The email address to show in the footer. Leave it empty to hide it.
  email: '',

  // [OPTIONAL] The custom date formatting. Use the format of moment.js.
  // https://momentjs.com/docs/#/displaying/format/
  datetimeFormat: 'MMM DD, YYYY HH:mm',
}
